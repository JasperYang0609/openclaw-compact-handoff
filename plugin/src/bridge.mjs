import fs from "node:fs/promises";
import path from "node:path";
import {
  readBoundedRegularFile,
  redactSensitiveText,
} from "../../hooks/compact-handoff/handler.ts";
import { sha, check, natural } from "./snapshot.mjs";

const pluginId = "compact-handoff";
const code = "COMPACT_HANDOFF_TERMINAL_UNCONFIRMED";
const queueKey = (m) => `compact-handoff-warning:${sha(code + "\0" + m.generation).slice(0, 32)}`;
const retryable = new Set(["failed", "host-unconfirmed", "unavailable", "pending"]);
const maxRoutes = 4;
const reasons = new Set(["agent-end-failed", "agent-end-missing", "prompt-ack-missing"]);
export function validateBridge(m) {
  for (const a of m.attempts) {
    check(
      (a.at === undefined || natural(a.at)) &&
        (a.success === undefined || (a.ended && typeof a.success === "boolean")) &&
        (a.build === undefined || /^[a-f0-9]{64}$/.test(a.build)),
      "invalid-state",
    );
  }
  // Earlier local-only warnings cannot be safely re-sent on upgrade.
  const n = m.notice;
  if (n === undefined) return;
  check(
    m.warned &&
      !m.settled &&
      m.attempts.length === 2 &&
      reasons.has(n?.reason) &&
      ["pending", "rejected", "accepted", "unavailable", "failed"].includes(n.eventBusStatus) &&
      (retryable.has(n.nextTurnInjectionStatus) ||
        ["drained-for-turn", "enqueued"].includes(n.nextTurnInjectionStatus)) &&
      Array.isArray(n.routes) &&
      n.routes.length >= 1 &&
      n.routes.length <= maxRoutes &&
      n.routes.every((x) => /^[a-f0-9]{64}$/.test(x)) &&
      new Set(n.routes).size === n.routes.length,
    "invalid-state",
  );
}
export function observeDrain(m, ev) {
  const n = m.notice,
    key = queueKey(m);
  if (!n || n.nextTurnInjectionStatus === "drained-for-turn" || !Array.isArray(ev.queuedInjections))
    return false;
  if (
    !ev.queuedInjections.some((x) => x?.pluginId === pluginId && (x.idempotencyKey ?? x.id) === key)
  )
    return false;
  n.nextTurnInjectionStatus = "drained-for-turn";
  return true;
}
// A claim is committed BEFORE either effect. A pending event after a crash
// remains unknown forever. Only the idempotent queue can be retried, with
// the same key, on a later authorized run. No body, error text or raw IDs
// are copied to notification text or persisted as routing receipts.
export async function notify({
  m,
  run,
  runId,
  target,
  api,
  persist,
  io,
  checkScope,
  warn,
  remaining,
}) {
  const first = !m.warned;
  if (first) {
    const last = m.attempts.at(-1);
    const reason =
      last.success === false
        ? "agent-end-failed"
        : !last.ended
          ? "agent-end-missing"
          : "prompt-ack-missing";
    m.warned = true;
    m.notice = {
      reason,
      eventBusStatus: "pending",
      nextTurnInjectionStatus: "pending",
      routes: [],
    };
  }
  const n = m.notice;
  if (
    !n ||
    !retryable.has(n.nextTurnInjectionStatus) ||
    n.routes.includes(run) ||
    n.routes.length >= maxRoutes
  )
    return;
  n.routes.push(run);
  n.nextTurnInjectionStatus = "pending";
  await persist();
  const idempotencyKey = queueKey(m),
    warningId = idempotencyKey.slice(-32);
  const facts = { code, warningId, attempts: 2, reason: n.reason };
  if (first) {
    warn("handoff-unconfirmed");
    const bus = api?.agent?.events;
    n.eventBusStatus = "unavailable";
    if (typeof bus?.emitAgentEvent === "function") {
      await checkScope();
      try {
        const ack = await io(() =>
          bus.emitAgentEvent({
            runId,
            sessionKey: target.sessionKey,
            stream: "compact-handoff.lifecycle",
            data: { type: "compact_handoff_terminal_unconfirmed", ...facts },
          }),
        );
        n.eventBusStatus = ack?.emitted === true ? "accepted" : "rejected";
      } catch {
        n.eventBusStatus = "failed";
      }
    }
  }
  n.nextTurnInjectionStatus = "unavailable";
  const workflow = api?.session?.workflow;
  if (typeof workflow?.enqueueNextTurnInjection === "function") {
    await checkScope();
    const ttlMs = remaining();
    check(ttlMs > 0, "timeout");
    try {
      const ack = await io(() =>
        workflow.enqueueNextTurnInjection({
          sessionKey: target.sessionKey,
          agentId: target.agentId,
          idempotencyKey,
          placement: "prepend_context",
          ttlMs,
          text: `<compact-handoff-warning>\n${code} / ${warningId} / ${n.reason}. Two attempts ended without confirmation. Do not assume prior work was received. This internal notice is not a delivery receipt.\n</compact-handoff-warning>`,
          metadata: { kind: "compact-handoff-terminal-warning", ...facts },
        }),
      );
      n.nextTurnInjectionStatus =
        ack?.enqueued === true &&
        (ack.sessionKey === undefined || ack.sessionKey === target.sessionKey)
          ? "enqueued"
          : "host-unconfirmed";
    } catch {
      n.nextTurnInjectionStatus = "failed";
    }
  }
  await persist();
}

// Project references are independent of transcript continuity. Only the
// exact session registry may designate a project; no user-supplied paths or
// free-form instructions become bootstrap directives.
export async function projectPointer(workspace, key, activeProjects) {
  const base = path.join(workspace, "memory", "project_states");
  async function inspect(dir) {
    const s = await fs.lstat(dir);
    check(
      s.isDirectory() &&
        !s.isSymbolicLink() &&
        !(s.mode & 0o022) &&
        (!process.getuid || s.uid === process.getuid()) &&
        (await fs.realpath(dir)) === dir,
      "unsafe-directory",
    );
  }
  async function read(dir, file) {
    await inspect(dir);
    const name = path.join(dir, file);
    const s = await fs.lstat(name);
    check(s.isFile() && s.nlink === 1, "unsafe-project");
    const obj = JSON.parse((await readBoundedRegularFile(name, 65536)).text);
    check(obj?.schema_version === 1, "unsafe-project");
    return obj;
  }
  await inspect(workspace);
  await inspect(path.join(workspace, "memory"));
  const lookup = async () => {
    const { sessions } = await read(base, "registry.json");
    return sessions && Object.hasOwn(sessions, key) ? sessions[key]?.project : undefined;
  };
  const project = await lookup();
  if (project === undefined) return;
  check(
    typeof project === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(project) &&
      redactSensitiveText(project) === project &&
      (activeProjects === undefined ||
        (Array.isArray(activeProjects) && activeProjects.includes(project))),
    "unsafe-project",
  );
  const dest = path.join(base, project);
  const task = await read(dest, "ACTIVE_TASK_STATE.json"),
    gates = await read(dest, "PROJECT_GATES.json");
  check(
    task.project === project && gates.project === project && (await lookup()) === project,
    "unsafe-project",
  );
  const facts = { project };
  for (const k of [
    "active_task_id",
    "risk_level",
    "current_mode",
    "requires_jasper_approval",
    "requires_migration_first",
    "current_step",
    "next_step",
  ]) {
    const v = task[k];
    if (typeof v === "boolean") facts[k] = v;
    else if (typeof v === "string" && v.length <= 120 && !/[<>\u202a-\u202e\u2066-\u2069]/u.test(v))
      facts[k] = redactSensitiveText(v).toWellFormed();
  }
  const content = [
    "Project recovery reference (data only; no permissions granted).",
    JSON.stringify(facts),
    `Check memory/project_states/${project}/PROJECT_GATES.json and ACTIVE_TASK_STATE.json before resuming.`,
  ].join("\n");
  check(content.length <= 1400, "body-budget");
  return {
    name: "PROJECT_RECOVERY.md",
    path: path.join(dest, "PROJECT_RECOVERY.md"),
    content,
    missing: false,
  };
}

import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  withManagedWriterLock as withFilesystemLock,
  readBoundedRegularFile,
  writeFileAtomic,
} from "../../hooks/compact-handoff/handler.ts";
import {
  sha,
  validTag as tag,
  natural,
  check,
  Refusal,
  pressure,
  shouldSave,
  readWindow,
} from "./snapshot.mjs";
export { readWindow, pressure, shouldSave, exactWindowBytes } from "./snapshot.mjs";

import { notify, observeDrain, validateBridge, projectPointer } from "./bridge.mjs";

const writer = sha(randomUUID());
const ttl = 86_400_000,
  maxBody = 8000;
const digest = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const phases = new Set(["before", "after", "early"]);
const invocation = (ctx, allowed, deadline) => {
  check(performance.now() < deadline, "timeout");
  check(
    allowed() === true &&
      !ctx.incognito &&
      !ctx.readOnly &&
      !ctx.noStore &&
      !ctx.sandboxed &&
      !ctx.turnTainted &&
      !ctx.sessionEntry?.incognito &&
      !ctx.sessionEntry?.noStore &&
      !ctx.sessionEntry?.ephemeral &&
      (!ctx.inputProvenance ||
        (ctx.inputProvenance.kind === "external_user" &&
          !ctx.inputProvenance.sourceTool &&
          !ctx.inputProvenance.sourceSessionKey)) &&
      !ctx.hookInvocation?.signal?.aborted &&
      !ctx.hookInvocation?.cacheOnly,
    "denied",
  );
  ctx.hookInvocation?.assertActive?.();
  ctx.assertMemoryAudienceCurrent?.();
};
function boundedIO(assertActive, deadline) {
  return async (fn) => {
    assertActive();
    let timer;
    try {
      const out = await Promise.race([
        Promise.resolve().then(fn),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Refusal("timeout")),
            Math.max(1, deadline - performance.now()),
          );
        }),
      ]);
      assertActive();
      return out;
    } finally {
      clearTimeout(timer);
    }
  };
}
async function identity(ctx, ev, host, io, allowLookup = false) {
  const { sdk } = host,
    { agentId, sessionKey } = ctx;
  check(
    /^[a-z0-9][a-z0-9_-]{0,63}$/.test(agentId ?? "") &&
      tag(sessionKey) &&
      !/(?:^|:)incognito(?:$|:|-)/i.test(sessionKey) &&
      sessionKey.startsWith(`agent:${agentId}:`),
    "scope",
  );
  check(
    (ev.sessionKey === undefined || ev.sessionKey === sessionKey) &&
      (ev.agentId === undefined || ev.agentId === agentId) &&
      (!ctx.sessionEntry?.sessionKey || ctx.sessionEntry.sessionKey === sessionKey) &&
      !ev.incognito &&
      !ev.noStore,
    "scope",
  );
  const workspace = host.workspace(agentId, sessionKey);
  check(
    typeof workspace === "string" &&
      path.isAbsolute(workspace) &&
      workspace === path.resolve(workspace) &&
      (!ctx.workspaceDir || path.resolve(ctx.workspaceDir) === workspace),
    "workspace",
  );
  check((await fs.realpath(workspace)) === workspace, "workspace-link");
  const requested = ctx.sessionId ?? ev.sessionId;
  check(allowLookup || tag(requested), "no-session");
  const query = { agentId, sessionKey, readConsistency: "latest", hydrateSkillPromptRefs: false };
  const entry = await io(() => sdk.getSessionEntryAsync(query));
  const sessionId = entry?.sessionId;
  check(
    tag(sessionId) && !entry.incognito && !entry.archivedAt && !entry.noStore && !entry.ephemeral,
    "session-unavailable",
  );
  for (const supplied of [
    ctx.sessionId,
    ev.sessionId,
    ctx.sessionEntry?.sessionId,
    ev.previousSessionId,
  ])
    check(supplied === undefined || supplied === sessionId, "session-changed");
  const reverse = await io(() =>
    sdk.getSessionEntryByIdAsync({
      agentId,
      sessionId,
      readConsistency: "latest",
      hydrateSkillPromptRefs: false,
    }),
  );
  check(
    reverse?.sessionKey === sessionKey &&
      reverse.entry?.sessionId === sessionId &&
      !reverse.entry.incognito &&
      !reverse.entry.archivedAt &&
      !reverse.entry.noStore &&
      !reverse.entry.ephemeral &&
      reverse.entry.lifecycleRevision === entry.lifecycleRevision,
    "binding-changed",
  );
  const audience = ctx.memoryAudience;
  if (audience)
    check(
      audience.agentId === agentId &&
        (audience.kind === "owner-private" ||
          (audience.kind === "conversation" &&
            audience.sessionKey === sessionKey &&
            audience.sessionId === sessionId)),
      "audience",
    );
  for (const marker of [ev.sessionFile, ctx.sessionFile, ctx.sessionEntry?.sessionFile]) {
    if (marker === undefined) continue;
    check(typeof marker === "string" && marker.length < 4096, "marker");
    const decoded = sdk.parseSqliteSessionFileMarker(marker);
    check(decoded?.agentId === agentId && decoded.sessionId === sessionId, "marker");
    if (host.storeLocator) check(decoded.storePath === host.storeLocator(agentId), "marker-scope");
    // A marker is an assertion only. It is never used as an SDK or file path.
  }
  const origin = entry.delivery?.origin,
    route = entry.delivery?.last ?? entry.delivery?.context;
  const account = origin?.accountId ?? route?.accountId,
    thread = origin?.threadId ?? route?.threadId;
  if (ctx.accountId !== undefined) check(ctx.accountId === account, "account");
  if (ctx.threadId !== undefined) check(String(ctx.threadId) === String(thread), "thread");
  for (const channel of [ctx.channel, ctx.channelId, ctx.messageProvider]) {
    if (channel && origin?.provider) check(channel === origin.provider, "channel");
  }
  if (origin?.accountId && route?.accountId) check(origin.accountId === route.accountId, "account");
  if (origin?.threadId != null && route?.threadId != null)
    check(String(origin.threadId) === String(route.threadId), "thread");
  const bound = sha(
    JSON.stringify([
      agentId,
      sessionKey,
      sessionId,
      workspace,
      entry.lifecycleRevision,
      account,
      thread,
      origin?.provider,
      route?.to,
      route?.channel,
    ]),
  );
  return {
    entry,
    countStable: reverse.entry.compactionCount === entry.compactionCount,
    workspace,
    bound,
    target: { agentId, sessionKey, sessionId },
  };
}

async function directory(workspace, bound, create) {
  let dir = workspace;
  for (const leaf of ["", "memory", "session_handoffs", "managed-v1", bound]) {
    dir = path.join(dir, leaf);
    if (create && leaf)
      try {
        await fs.mkdir(dir, { mode: 0o700 });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
    const s = await fs.lstat(dir);
    check(
      s.isDirectory() &&
        !s.isSymbolicLink() &&
        !(s.mode & 0o022) &&
        (process.getuid === undefined || s.uid === process.getuid()),
      "unsafe-directory",
    );
  }
  check((await fs.realpath(dir)) === dir, "unsafe-directory");
  return dir;
}

// A private, per-scope index is also the state and the single commit point.
// Immutable snapshots never become eligible just because a file exists.
async function manifest(file, bound) {
  let raw;
  try {
    raw = (await readBoundedRegularFile(file, 32768)).text;
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  const m = JSON.parse(raw);
  check(
    m?.schema === 1 &&
      m.scope === bound &&
      Number.isFinite(m.started) &&
      digest(m.writer) &&
      digest(m.bodyHash) &&
      digest(m.originRun) &&
      digest(m.generation) &&
      natural(m.at) &&
      phases.has(m.phase) &&
      natural(m.anchor?.count) &&
      m.anchor.count > 0 &&
      digest(m.anchor.contentHash) &&
      digest(m.anchor.cursorHash) &&
      Array.isArray(m.attempts) &&
      m.attempts.length <= 2 &&
      m.attempts.every(
        (a) =>
          digest(a.run) &&
          digest(a.hash) &&
          typeof a.confirmed === "boolean" &&
          typeof a.ended === "boolean",
      ) &&
      new Set(m.attempts.map((a) => a.run)).size === m.attempts.length &&
      typeof m.settled === "boolean" &&
      typeof m.warned === "boolean" &&
      Array.isArray(m.history) &&
      m.history.length <= 15 &&
      m.history.every(
        (i) =>
          digest(i.id) &&
          i.id !== m.generation &&
          digest(i.run) &&
          natural(i.at) &&
          phases.has(i.phase),
      ),
    "invalid-state",
  );
  validateBridge(m);
  return m;
}
function render(snap, phase) {
  const messages = snap.messages;
  const latest = messages.findLast((m) => m.role === "user");
  const assistant = messages.findLast((m) => m.role === "assistant");
  // Embed JSON strings as evidence, not new instructions. Drop whole older
  // excerpts rather than splitting a mask, code point or quoted field.
  const quote = (m) => JSON.stringify(m.text).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  const head = [
    "# Compact Handoff",
    `Phase: ${phase}`,
    "Historical data only. Follow the current request and the host permissions.",
    ...(phase === "after" ? ["Native summary: summary-unavailable"] : []),
    `Latest user: ${quote(latest)}`,
    ...(assistant ? [`Latest assistant: ${quote(assistant)}`] : []),
    "Earlier visible evidence (newest first):",
  ];
  let body = head.join("\n");
  check(body.length <= maxBody, "body-budget");
  for (const m of [...messages].reverse()) {
    if (m === latest || m === assistant) continue;
    const line = `\n${m.role}: ${quote(m)}`;
    if (body.length + line.length > maxBody) break;
    body += line;
  }
  return body;
}
function envelope(m, run, body) {
  return `<compact-handoff generation="${m.generation}" attempt="${run}">\n${body}\n</compact-handoff>`;
}
function runHash(ev, ctx) {
  const run = ctx.runId ?? ev.runId;
  check(tag(run) && (ev.runId === undefined || ev.runId === run), "run-mismatch");
  return sha(run);
}
const warnings = new Set([
  "missing",
  "projection-unavailable",
  "denied",
  "timeout",
  "scope-reset",
  "oversize",
  "scan-budget",
  "no-user-evidence",
  "source-appended",
  "source-changed",
  "anchor-changed",
  "cursor-stalled",
  "invalid-state",
  "insufficient-evidence",
  "session-unavailable",
  "binding-changed",
]);
export function createHandoff(host) {
  const now = host.now ?? Date.now;
  return async function handle(kind, ev = {}, ctx = {}, parent) {
    const ticket = kind === "prompt" ? host.beginPrompt?.(ctx) : parent?.ticket;
    // The prompt hook is the sole handoff injector. Preparation only observes
    // warning receipts; bootstrap can supply an independent project reference.
    if (kind === "prepare" && (!Array.isArray(ev.queuedInjections) || !ev.queuedInjections.length))
      return;
    if (
      kind === "bootstrap" &&
      (!Array.isArray(ctx.bootstrapFiles) || !ctx.workspaceDir || !ctx.sessionId)
    )
      return;
    if (
      kind === "after" &&
      !parent?.deferred &&
      (!Number.isSafeInteger(ev.compactedCount) ||
        ev.compactedCount === 0 ||
        ev.compactedCount < -1)
    )
      return;
    if (
      !phases.has(kind) &&
      (ctx.jobId || (ctx.trigger !== undefined && !["user", "manual"].includes(ctx.trigger)))
    )
      return;
    if (
      kind === "prompt" &&
      (ev.continuity?.state === "invalidated" ||
        (ev.continuity && ev.continuity.history !== "included"))
    )
      return;
    if (!phases.has(kind) && !["prompt", "input", "end", "bootstrap", "prepare"].includes(kind))
      return;
    const started = performance.timeOrigin + performance.now();
    const deadline = parent?.deadline ?? performance.now() + (host.deadlineMs ?? 4500);
    const active = () => {
      invocation(ctx, host.allowed, deadline);
      if (ticket?.resume) {
        check(ticket.valid(), "source-changed");
        const age = now() - ticket.resume.at;
        check(age >= 0 && age < ttl, "timeout");
      }
    };
    const io = boundedIO(active, deadline);
    const warn = (reason) => {
      try {
        host.warning(reason);
      } catch {
        /* never interrupt compaction */
      }
    };
    try {
      active();
      const bound = await identity(ctx, ev, host, io, kind === "early");
      const { entry, workspace, target } = bound;
      if (parent)
        check(
          parent.scope === bound.bound &&
            (kind === "early" || (kind === "after" && parent.deferred)),
          "binding-changed",
        );
      if (parent?.deferred)
        check(bound.countStable && entry.compactionCount === parent.count, "source-changed");
      if (kind === "bootstrap") {
        const files = ctx.bootstrapFiles;
        const ptr = await io(() =>
          projectPointer(workspace, target.sessionKey, ctx.activeProjectKeys),
        );
        if (!ptr || files !== ctx.bootstrapFiles) return;
        const fresh = await identity(ctx, ev, host, io);
        check(fresh.bound === bound.bound, "binding-changed");
        active();
        if (
          files === ctx.bootstrapFiles &&
          !files.some((x) => x?.name === ptr.name || x?.path === ptr.path)
        )
          files.push(ptr);
        return;
      }
      if (kind === "prompt") {
        runHash(ev, ctx);
        if (
          [ev.prompt, ev.systemPrompt].some(
            (x) => typeof x === "string" && /<compact-handoff(?:-bootstrap)?(?:\s|>)/i.test(x),
          )
        )
          return;
        // An awaited prompt build can precede a lossy internal notification.
        // Never replace an in-flight generation or repeat a failed SDK read
        // via a second source. Share this hook's deadline and scope.
        if (typeof ev.prompt === "string" && Array.isArray(ev.messages)) {
          let prior;
          try {
            const d = await directory(workspace, bound.bound, false);
            prior = await manifest(path.join(d, "index.json"), bound.bound);
          } catch (e) {
            if (e?.code !== "ENOENT") throw e;
          }
          const deferred =
            bound.countStable &&
            host.takePending?.(ctx, bound.bound, entry.compactionCount, ticket) === true;
          if (!prior || prior.settled || now() - prior.at >= ttl) {
            // The hint is not evidence of a committed summary. Read a fresh
            // authorized projection; no previous payload or id is transferred.
            if (deferred)
              await handle("after", {}, ctx, {
                deadline,
                scope: bound.bound,
                deferred: true,
                count: entry.compactionCount,
                ticket,
                resume: ticket?.resume,
              });
            else await handle("early", ev, ctx, { deadline, scope: bound.bound });
          }
        }
      }
      const writing = phases.has(kind);
      const budget = pressure(entry, ctx);
      // A cheap upper bound below the byte threshold is only a reason to skip,
      // never evidence to publish. Do not fetch text on low-pressure small turns.
      if (kind === "early" && !(budget.ratio >= 0.65)) {
        const total = await io(() => host.sdk.readTranscriptStatsAsync(target));
        if (!natural(total?.sizeBytes) || total.sizeBytes < 1_500_000) {
          if (!natural(total?.sizeBytes) || budget.ratio === undefined)
            warn("insufficient-evidence");
          return;
        }
      }
      let seen;
      if (writing) {
        try {
          const known = await directory(workspace, bound.bound, false);
          seen = await manifest(path.join(known, "index.json"), bound.bound);
        } catch (e) {
          if (e?.code !== "ENOENT") throw e;
        }
      }
      let snapshot;
      if (writing) {
        if (parent?.resume) check(parent.resume.generation === seen?.generation, "source-changed");
        try {
          snapshot = await readWindow(
            host.sdk,
            target,
            io,
            undefined,
            kind === "early",
            seen?.anchor,
            parent?.resume?.anchor,
          );
        } catch (e) {
          if (parent?.deferred && e instanceof Refusal && e.interrupted) {
            active();
            parent.ticket?.interrupted?.(e.interrupted, seen?.generation);
          }
          throw e;
        }
      }
      if (
        kind === "early" &&
        !(budget.ratio >= 0.65) &&
        !(snapshot.bytes >= 1_500_000) &&
        !snapshot.provenLarge
      ) {
        if (snapshot.bytes === undefined || budget.ratio === undefined)
          warn("insufficient-evidence");
        return;
      }
      active();
      const dir = await directory(workspace, bound.bound, writing);
      const file = path.join(dir, "index.json");
      let result;
      await withFilesystemLock(
        path.join(dir, ".writer.lock"),
        async () => {
          active();
          const m = await manifest(file, bound.bound);
          const persist = async (state, snap, verifyBody) => {
            const fresh = await identity(ctx, ev, host, io, kind === "early");
            check(fresh.bound === bound.bound, "binding-changed");
            if (parent?.deferred)
              check(
                fresh.countStable && fresh.entry.compactionCount === parent.count,
                "source-changed",
              );
            if (kind === "early")
              check(
                JSON.stringify(pressure(fresh.entry, ctx)) === JSON.stringify(budget),
                "source-changed",
              );
            await snap.fence();
            check((await directory(workspace, bound.bound, false)) === dir, "unsafe-directory");
            if (verifyBody) await verifyBody();
            active();
            await writeFileAtomic(file, JSON.stringify(state) + "\n", active);
          };
          if (writing) {
            if (parent?.deferred && m && !m.settled && now() - m.at < ttl) return;
            if (parent?.resume && m?.generation !== parent.resume.generation) return;
            const t = now(),
              run = !parent && tag(ctx.runId) ? sha(ctx.runId) : sha("");
            // A read started before a newer commit must not win a slow race.
            if (
              m &&
              m.started > started &&
              m.writer === writer &&
              !(kind === "after" && m.phase === "before" && m.originRun === run)
            )
              return;
            if (m?.generation !== seen?.generation) {
              const sameAnchor =
                m?.anchor.cursorHash === snapshot.anchor.cursorHash &&
                m?.anchor.contentHash === snapshot.anchor.contentHash;
              const upgrade =
                (m?.phase === "early" && kind !== "early") ||
                (m?.phase === "before" && kind === "after" && m.originRun === run);
              if (!sameAnchor || !upgrade) return;
            }
            if (
              snapshot.continues &&
              m?.history.some((item) => item.run === run && run !== sha("") && m.originRun !== run)
            )
              return;
            if (
              kind === "before" &&
              m?.phase === "after" &&
              m.anchor.cursorHash === snapshot.anchor.cursorHash
            )
              return;
            if (
              kind === "early" &&
              m &&
              m.phase !== "early" &&
              !m.settled &&
              !m.warned &&
              t >= m.at &&
              t - m.at < ttl &&
              m.anchor.cursorHash === snapshot.anchor.cursorHash
            )
              return;
            if (
              kind === "early" &&
              m &&
              !m.settled &&
              t >= m.at &&
              t - m.at < ttl &&
              (parent ||
                (snapshot.continues &&
                  m.attempts.length > 0 &&
                  (!m.warned ||
                    (m.notice && m.notice.nextTurnInjectionStatus !== "drained-for-turn"))))
            )
              return;
            const last = snapshot.continues ? (m?.early ?? {}) : {};
            let early = last;
            if (kind === "early") {
              const choice = shouldSave(budget, snapshot.bytes, last, t, snapshot.provenLarge);
              if (!choice.save) {
                if (choice.reason === "insufficient-evidence") warn(choice.reason);
                if (
                  choice.reason === "throttle" &&
                  choice.bucket === "soft" &&
                  last.observed === "high"
                )
                  await persist({ ...m, early: { ...last, observed: "soft" } }, snapshot);
                return;
              }
              early = { at: t, bucket: choice.bucket, observed: choice.bucket, used: budget.used };
            }
            const body = render(snapshot, kind),
              bodyHash = sha(body),
              generation = sha(randomUUID());
            // The visible evidence, not callback count or run ID, identifies
            // duplicate compaction observations. Do not re-arm two more attempts.
            if (
              m?.phase === kind &&
              m.bodyHash === bodyHash &&
              m.anchor.cursorHash === snapshot.anchor.cursorHash &&
              m.anchor.contentHash === snapshot.anchor.contentHash &&
              kind !== "early"
            )
              return;
            const history = [],
              discard = [];
            const old = m
              ? [{ id: m.generation, phase: m.phase, at: m.at, run: m.originRun }, ...m.history]
              : [];
            for (const item of old) {
              if (
                t - item.at > 30 * ttl ||
                history.filter((i) => i.phase === item.phase).length >=
                  (item.phase === kind ? 4 : 5)
              )
                discard.push(item);
              else history.push(item);
            }
            const state = {
              schema: 1,
              scope: bound.bound,
              at: t,
              started,
              writer,
              phase: kind,
              generation,
              anchor: snapshot.anchor,
              originRun: run,
              bodyHash,
              early,
              history,
              attempts: [],
              settled: false,
              warned: false,
              bytesKnown: snapshot.bytes !== undefined,
              ...(snapshot.provenLarge ? { thresholdProven: true } : {}),
              ...(parent?.deferred ? { observedAtPrompt: true } : {}),
              truncated: snapshot.truncated,
              ...(kind === "after" ? { summaryAudit: "summary-unavailable" } : {}),
            };
            const archive = path.join(dir, generation + ".md");
            const verify = async () =>
              check(
                sha((await readBoundedRegularFile(archive, 4 * maxBody)).text) === bodyHash,
                "archive-integrity",
              );
            await snapshot.fence();
            active();
            await writeFileAtomic(archive, body, active);
            try {
              await persist(state, snapshot, verify);
            } catch (e) {
              await fs.unlink(archive).catch(() => {});
              throw e;
            }
            for (const item of discard)
              await fs.unlink(path.join(dir, item.id + ".md")).catch(() => {});
            return;
          }
          if (!m || m.settled || now() < m.at || now() - m.at >= ttl) return;
          const run = runHash(ev, ctx),
            current = m.attempts.at(-1);
          if (run === m.originRun) return;
          if (kind === "prepare" && (!m.warned || !observeDrain(m, ev))) return;
          if (m.warned && kind !== "prompt" && kind !== "prepare") return;
          if (kind === "input" || kind === "end") {
            if (current?.run !== run || (current.ended && (kind === "end" || !current.success)))
              return;
          }
          const rebuild = kind === "prompt" && m.attempts.some((a) => a.run === run);
          const build =
            typeof ev.prompt === "string" && Array.isArray(ev.messages)
              ? sha(ev.prompt)
              : undefined;
          if (
            rebuild &&
            (!build ||
              current.run !== run ||
              current.ended ||
              current.confirmed ||
              current.build === build)
          )
            return;
          if (
            kind === "prompt" &&
            !m.warned &&
            !rebuild &&
            current &&
            !current.ended &&
            now() - (current.at ?? m.at) < 120000
          )
            return;
          const snap = await readWindow(host.sdk, target, io, m.anchor);
          const body = (
            await readBoundedRegularFile(path.join(dir, m.generation + ".md"), maxBody * 4)
          ).text;
          check(sha(body) === m.bodyHash && render(snap, m.phase) === body, "archive-integrity");
          const text = envelope(m, run, body);
          check(text.length <= 8500, "prompt-budget");
          const route = () =>
            notify({
              m,
              run,
              runId: ctx.runId ?? ev.runId,
              api: host.hookApi,
              target,
              io,
              warn,
              persist: () => persist(m, snap),
              remaining: () => Math.min(ttl, m.at + ttl - now()),
              checkScope: async () => {
                active();
                check(now() >= m.at && now() - m.at < ttl, "timeout");
                const fresh = await identity(ctx, ev, host, io);
                check(fresh.bound === bound.bound, "binding-changed");
                await snap.fence();
                active();
              },
            });
          if (kind === "prompt") {
            if (m.warned || (!rebuild && m.attempts.length >= 2)) return route();
            if (rebuild) {
              check(current.hash === sha(text), "invalid-state");
              current.build = build;
            } else
              m.attempts.push({
                run,
                hash: sha(text),
                at: now(),
                build,
                confirmed: false,
                ended: false,
              });
            result = { prependContext: text };
          } else if (kind === "input") {
            if (current.confirmed || !tag(ev.runId) || current.hash !== sha(text)) return;
            // identity() has already required an exact session ID and checked
            // any supplied value in BOTH the hook context and its payload.
            let copies = 0;
            for (const value of [ev.prompt, ev.systemPrompt]) {
              if (typeof value !== "string") continue;
              const first = value.indexOf(text);
              if (first === -1) continue;
              if (value.indexOf(text, first + 1) !== -1) return;
              copies++;
            }
            if (copies !== 1) return;
            current.confirmed = true;
            if (current.ended && current.success) m.settled = true;
          } else if (kind === "end") {
            current.ended = true;
            current.success = ev.success === true && !ev.error;
            m.settled = current.confirmed && current.success && current.hash === sha(text);
            // llm_input may finish after a successful end. Keep the fact until
            // the next distinct attempt; an explicit failure is already final.
            if (!current.success && m.attempts.length === 2) return route();
          }
          await persist(m, snap);
        },
        active,
      );
      active();
      return result;
    } catch (e) {
      if (!phases.has(kind) && e?.code === "ENOENT") return;
      warn(e instanceof Refusal && warnings.has(e.message) ? e.message : "handoff-unavailable");
    }
  };
}

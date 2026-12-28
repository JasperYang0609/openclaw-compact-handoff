// Local release gate. Run ONLY inside the disposable, network-denied profile
// described in the validation report. No dummy DB, public API mocks or paid model.
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { unpack } from "./test_plugin_pack.mjs";
const env = process.env,
  root = env.CH_TEST_ROOT,
  host = env.HOST_TEST_SOURCE,
  pkg = env.HOST_PACKAGE;
const isolated =
  root &&
  host &&
  pkg &&
  env.CH_REAL_HOST === "1" &&
  env.CH_ISOLATED === "yes" &&
  root === env.HOME &&
  root === env.TMPDIR &&
  root === env.OPENCLAW_HOME &&
  env.OPENCLAW_CONFIG_PATH === path.join(root, "test.json") &&
  env.OPENCLAW_STATE_DIR === path.join(root, ".openclaw") &&
  path.basename(root).startsWith("ch-synthetic-") &&
  path.isAbsolute(root) &&
  path.resolve(root) === root &&
  (await fs.realpath(root)) === root &&
  !Object.keys(env).some((k) => /(?:_TOKEN|API_KEY|_SECRET|PASSWORD|_PRIVATE_KEY|PROXY)$/i.test(k));
if (!isolated) {
  console.error("BLOCKED: require a fresh, private, network-denied SQLite fixture profile");
  process.exit(2);
}
process.chdir(root);
const stageCheck = (ok, name) => {
  if (!ok) throw Error(name);
};
const absence = async (f) =>
  fs.lstat(f).then(
    () => false,
    (e) => {
      if (e.code === "ENOENT") return true;
      throw e;
    },
  );
for (const f of [".openclaw", ".env", "test.json", "node_modules", "work-a", "work-b", "package"])
  assert.ok(await absence(path.join(root, f)));
assert.equal((await fs.stat(root)).mode & 0o077, 0);
const req = createRequire(path.join(pkg, "package.json"));
assert.equal(req("./package.json").version, "2026.12.15");
// Test-only fixture imports must never redirect the installed SDK.
const tsxEntry = createRequire(path.join(host, "package.json")).resolve("tsx/esm/api");
const { register } = await import(pathToFileURL(tsxEntry));
const tsx = register({ namespace: "sqlite-writer", tsconfig: path.join(host, "tsconfig.json") });
const source = (name) =>
  tsx.import(pathToFileURL(path.join(host, "src", name)).href, import.meta.url);
const load = (sub) => {
  const entry = req.resolve("openclaw/plugin-sdk/" + sub);
  assert.ok(entry.startsWith(pkg + "/dist/plugin-sdk/"));
  return import(pathToFileURL(entry));
};
const workspaceA = path.join(root, "work-a"),
  workspaceB = path.join(root, "work-b");
const a = {
  agentId: "sample",
  sessionId: "same-id",
  sessionKey: "agent:sample:discord:channel:111111111111111111",
};
const b = {
  agentId: "other",
  sessionId: "same-id",
  sessionKey: "agent:other:discord:channel:222222222222222222",
};
const grant = {
  enabled: true,
  hooks: { allowConversationAccess: true, allowPromptModification: true },
};
const config = {
  agents: {
    ownership: "explicit",
    entries: { [a.agentId]: { workspace: workspaceA }, [b.agentId]: { workspace: workspaceB } },
  },
  plugins: { allow: ["compact-handoff"], entries: { "compact-handoff": grant } },
};
const useWorkspace = (cfg, id) => cfg.agents.entries[id]?.workspace;
const scopes = [],
  warnings = [];
let stage = "prepare",
  store,
  closeFixture,
  final = false;
const prohibited =
  /B9|OLD-DO-NOT-USE|RETIRED-BRANCH|FAKE_BANNED_VALUE_83|TOOL_NOISE|FORWARDED|DISCARDED/;
const user = "A7 使用藍色。限制：只測試不發布。下一步：核對兩個欄位。日本語🌍";
const verify = (text) =>
  stageCheck(
    ["A7", "使用藍色", "只測試不發布", "核對兩個欄位", "日本語🌍"].every((x) => text.includes(x)) &&
      !prohibited.test(text),
    "content or isolation",
  );
const now = new Date().toISOString();
const message = (id, parentId, content, role = "user", extra = {}) => ({
  type: "message",
  id,
  parentId,
  message: {
    role,
    content,
    ...(role === "user" ? { provenance: { kind: "external_user" } } : {}),
    ...extra,
  },
  timestamp: now,
});
const entry = (sessionId, totalTokens) => ({
  sessionId,
  updatedAt: Date.now(),
  totalTokens,
  totalTokensFresh: true,
  totalTokensVersion: 2,
  contextTokens: 475000,
  contextTokensSource: "runtime",
  model: "example",
  modelProvider: "fixture",
  agentHarnessId: "openclaw",
});
const header = { type: "session", version: 3, id: a.sessionId, timestamp: now, cwd: workspaceA };
const reset = (parentId, keep) => ({
  type: "reset",
  id: "reset",
  parentId,
  timestamp: now,
  reason: "idle",
  ...(keep ? { firstKeptEntryId: keep } : {}),
});
const compact = {
  type: "compaction",
  id: "compact",
  parentId: "ua",
  timestamp: now,
  summary: "SYNTHETIC_NOT_AUDITED",
  firstKeptEntryId: "ua",
  tokensBefore: 10,
};
const bytes = (items) => items.reduce((n, item) => n + Buffer.byteLength(JSON.stringify(item)), 0);
const read = async (workspace) => {
  const dir = path.join(workspace, "memory", "session_handoffs", "managed-v1");
  if (await absence(dir)) return { text: "", all: "", m: null };
  const names = await fs.readdir(dir);
  stageCheck(names.length === 1, "one exact scope");
  const sub = path.join(dir, names[0]);
  const m = JSON.parse(await fs.readFile(path.join(sub, "index.json"), "utf8"));
  const text = await fs.readFile(path.join(sub, m.generation + ".md"), "utf8");
  const all = (
    await Promise.all((await fs.readdir(sub)).map((f) => fs.readFile(path.join(sub, f), "utf8")))
  ).join("\n");
  return { m, text, all };
};
try {
  for (const ws of [workspaceA, workspaceB]) await fs.mkdir(ws, { mode: 0o700 });
  await fs.writeFile(env.OPENCLAW_CONFIG_PATH, JSON.stringify({ agents: config.agents }), {
    flag: "wx",
    mode: 0o600,
  });
  const { base, sha256 } = await unpack(root);
  console.log("verified package", sha256);
  // Enable standard ESM public subpath resolution in this test only. The link
  // lives outside the unpacked artifact and is never in a distribution.
  await fs.mkdir(path.join(root, "node_modules"));
  await fs.symlink(pkg, path.join(root, "node_modules", "openclaw"), "dir");
  stage = "test-support";
  const cfg = await source("plugin-sdk/runtime-config-snapshot.ts");
  const writer = await source(
    "config/sessions/session-accessor.sqlite-transcript-write.test-support.ts",
  );
  const { closeOpenClawAgentDatabasesAsync } = await source("state/openclaw-agent-db.ts");
  const { closeOpenClawStateDatabaseAsync } = await source("state/openclaw-state-db.ts");
  closeFixture = async () => {
    await closeOpenClawAgentDatabasesAsync(root);
    await closeOpenClawStateDatabaseAsync();
  };
  const runtime = await load("runtime-config-snapshot");
  store = await load("session-store-runtime");
  const visible = await load("context-engine-transcript-runtime");
  await cfg.captureRuntimeConfigAsyncReader()();
  await runtime.captureRuntimeConfigAsyncReader()();
  runtime.setRuntimeConfigSnapshot(config);
  stage = "register";
  const ext = (await import(pathToFileURL(path.join(base, "dist/index.js")))).default;
  const typed = new Map(),
    events = new Map();
  ext.register({
    config,
    runtime: {
      version: "2026.12.15",
      agent: { resolveAgentWorkspaceDir: useWorkspace, session: store },
    },
    logger: { warn: (line) => warnings.push(line) },
    on(name, handler) {
      assert(!typed.has(name));
      typed.set(name, handler);
    },
    registerHook(names, handler, options) {
      assert.ok(options.name);
      for (const n of names) {
        assert(!events.has(n));
        events.set(n, handler);
      }
    },
  });
  assert.equal(typed.size, 6);
  assert.equal(events.size, 2);
  const ctx = (scope, runId) => ({
    ...scope,
    workspaceDir: useWorkspace(config, scope.agentId),
    runId,
  });
  const call = (name, event = {}, run = "origin", scope = a) =>
    typed.get(name)(event, ctx(scope, run));
  const early = (scope) =>
    events.get("message:preprocessed")({
      type: "message",
      action: "preprocessed",
      sessionKey: scope.sessionKey,
      context: { channelId: "discord", body: "B9" },
    });
  const loc = (scope) => store.resolveStorePath(undefined, { agentId: scope.agentId });
  const marker = (scope) =>
    store.formatSqliteSessionFileMarker({ ...scope, storePath: loc(scope) });
  const snapshot = () => read(workspaceA);
  for (const scope of [a, b]) {
    stage = "create-" + scope.agentId;
    const storePath = loc(scope);
    assert.ok(storePath.startsWith(root + path.sep));
    assert.ok(await absence(storePath));
    const { sessionKey, agentId, sessionId } = scope;
    await store.upsertSessionEntry({
      agentId,
      sessionKey,
      entry: entry(sessionId, scope === a ? 80000 : 310000),
    });
    scopes.push(scope);
    const reverse = await store.getSessionEntryByIdAsync({
      agentId,
      sessionId,
      readConsistency: "latest",
    });
    assert.equal(reverse?.sessionKey, sessionKey);
  }
  const filler = Array.from({ length: 155 }, (_, i) =>
    message("n" + i, i ? "n" + (i - 1) : null, "文".repeat(3300), "assistant"),
  );
  const rows = [
    ...filler,
    message("tool", "n154", "TOOL_NOISE", "toolResult"),
    message("fwd", "tool", "FORWARDED", "user", { provenance: { kind: "inter_session" } }),
    message("safe", "fwd", "api_key=FAKE_BANNED_VALUE_83", "assistant"),
    message("ua", "safe", user),
  ];
  stage = "write-a";
  await writer.replaceTranscriptEvents(a, rows);
  stage = "write-b";
  await writer.replaceTranscriptEvents(b, [message("ub", null, "B9 unrelated")]);
  for (const s of scopes) {
    assert.ok(await absence(loc(s)));
    assert.ok(await absence(path.join(path.dirname(loc(s)), s.sessionId + ".jsonl")));
  }
  const stats = await store.readTranscriptStatsAsync(a);
  assert.ok(bytes(rows) > 1500000);
  assert.equal(stats.sizeBytes, bytes(rows) + rows.length - 1);
  const peek = await visible.readSessionTranscriptVisibleMessageDelta({
    ...a,
    start: "reset-window",
    maxMessages: 128,
    maxBytes: 256000,
  });
  assert.ok(peek.hasMore && !peek.entries.some((m) => m.entryId === "ua"));
  console.log(
    "SQLite only: separate agents, shared ID, distinct keys; multipage=true statsExact=true",
  );
  const setUsageA = (used) => store.upsertSessionEntry({
    agentId: a.agentId, sessionKey: a.sessionKey, entry: entry(a.sessionId, used),
  });
  stage = "early-a";
  await early(a);
  stageCheck((await snapshot()).m === null, "bytes alone must not trigger");
  await setUsageA(308750);
  await early(a);
  await setUsageA(80000);
  const first = await snapshot();
  stageCheck(first.m?.phase === "early" && first.m.bytesKnown, "65% with byte diagnostics");
  verify(first.text);
  assert.ok(!prohibited.test(first.all));
  stage = "early-b";
  await early(b);
  const other = await read(workspaceB);
  stageCheck(
    other.m?.phase === "early" && other.text.includes("B9") && !other.all.includes("A7"),
    "ratio only",
  );
  console.log(
    "PASS packed entry: A high bytes skipped until 65%; B high ratio/low bytes; exact semantic markers; no cross-read",
  );
  stage = "mixed";
  const folder = path.dirname(loc(a));
  await fs.mkdir(folder, { recursive: true });
  const stale = path.join(folder, a.sessionId + ".jsonl");
  await fs.writeFile(stale, JSON.stringify(message("old", null, "OLD-DO-NOT-USE")) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  await fs.writeFile(
    loc(a),
    JSON.stringify({
      [a.sessionKey]: {
        sessionId: a.sessionId,
        sessionFile: stale,
        totalTokens: 400000,
        contextTokens: 475000,
      },
    }),
    { flag: "wx", mode: 0o600 },
  );
  await call("before_compaction", {
    sessionFile: marker(a),
    messageCount: rows.length,
    messages: [{ role: "user", content: "B9" }],
  });
  const pre = await snapshot();
  stageCheck(pre.m?.phase === "before", "before");
  verify(pre.text);
  stage = "after-boundary";
  const result = writer.appendTranscriptEventSync(a, compact);
  stageCheck(result.ok && result.value, "official append");
  await call("after_compaction", { sessionFile: marker(a), messageCount: 5, compactedCount: 8 });
  const post = await snapshot();
  verify(post.text);
  stageCheck(
    post.m.phase === "after" &&
      post.m.summaryAudit === "summary-unavailable" &&
      !post.all.includes("SYNTHETIC_NOT_AUDITED"),
    "audit unavailable",
  );
  stage = "restore";
  assert.equal(await call("agent_turn_prepare", {}, "next"), undefined);
  const prompt =
    (
      await call(
        "before_prompt_build",
        { prompt: "question", messages: [], continuity: { state: "resumed", history: "included" } },
        "next",
      )
    )?.prependContext ?? "";
  verify(prompt);
  assert.equal(await call("before_prompt_build", {}, "next"), undefined);
  stage = "append"; // Same host-only test fixture entry as cleanup-service.test-support.ts.
  // The generic event writer explicitly refuses message events.
  const { appendTranscriptMessageSync } = await source("config/sessions/session-accessor.ts");
  const added = appendTranscriptMessageSync(a, {
    eventId: "next",
    parentId: "compact",
    message: message("next", "compact", "new question").message,
  });
  stageCheck(
    added.ok && added.value?.appended === true && added.value.messageId === "next",
    "append new turn",
  );
  const checkTail = await visible.readSessionTranscriptVisibleMessageDelta({
    ...a,
    start: "reset-window",
    maxMessages: 200,
    maxBytes: 2000000,
  });
  stageCheck(
    checkTail.kind === "page" && !checkTail.hasMore && checkTail.entries.at(-1)?.entryId === "next",
    "appended identity",
  );
  await call(
    "llm_input",
    { sessionId: a.sessionId, runId: "next", prompt: prompt + "\nquestion", historyMessages: [] },
    "next",
  );
  stageCheck((await snapshot()).m.attempts.at(-1)?.confirmed, "input confirm");
  await call("agent_end", { runId: "next", success: true, messages: [] }, "next");
  stageCheck((await snapshot()).m.settled, "settled");
  assert.equal(await call("before_prompt_build", {}, "again"), undefined);
  assert.ok(!prohibited.test((await snapshot()).all));
  console.log(
    "PASS SQLite plus stale files; synthetic before/compaction row/after; append; one complete envelope + same-run end",
  );
  stage = "reset-retain";
  const withheld = message("prior", null, "DISCARDED" + "字".repeat(505000), "assistant");
  const keep = message("ua", "prior", user);
  await writer.replaceTranscriptEvents(a, [
    header,
    withheld,
    keep,
    reset("ua", "ua"),
    message("now", "reset", "retained current", "assistant"),
  ]);
  const prior = (await snapshot()).all;
  await early(a);
  assert.equal((await snapshot()).all === prior, true);
  await call("before_compaction", { sessionFile: marker(a) }, "retained");
  const kept = await snapshot();
  verify(kept.text);
  assert.equal(kept.m.bytesKnown, false);
  assert.equal(kept.m.phase, "before");
  stageCheck(kept.m.generation !== post.m.generation, "retained write");
  stage = "reset-clear";
  await writer.replaceTranscriptEvents(a, [
    header,
    withheld,
    keep,
    reset("ua"),
    message("clear", "reset", "CLEAR-ONLY"),
  ]);
  assert.equal(await call("before_prompt_build", {}, "after-clear"), undefined);
  await call("before_compaction", {}, "clear");
  const clear = await snapshot();
  stageCheck(clear.text.includes("CLEAR-ONLY") && !clear.text.includes("A7"), "clear reset");
  stage = "branch";
  await writer.replaceTranscriptEvents(a, [
    header,
    message("shared", null, "shared", "assistant"),
    message("old", "shared", "RETIRED-BRANCH"),
    message("new", "shared", "NEW-BRANCH"),
  ]);
  assert.equal(await call("before_prompt_build", {}, "after-branch"), undefined);
  await call("before_compaction", {}, "branch");
  const branch = await snapshot();
  stageCheck(
    branch.text.includes("NEW-BRANCH") && !prohibited.test(branch.all),
    "branch isolation",
  );
  console.log(
    "PASS retained tail, clear reset, branch removal, no historical-size trigger and no old injection",
  );
  stage = "oversize";
  await writer.replaceTranscriptEvents(a, [
    message("big", null, "界".repeat(705000)),
    message("end", "big", user),
  ]);
  await call("before_compaction", {}, "big");
  stageCheck((await snapshot()).all === branch.all, "oversized overwrite");
  stage = "empty";
  await writer.replaceTranscriptEvents(a, []);
  await call("after_compaction", { compactedCount: 3 }, "empty");
  assert.equal(await call("before_prompt_build", {}, "empty-next"), undefined);
  stageCheck((await snapshot()).all === branch.all, "empty overwrite");
  stage = "revoked";
  runtime.setRuntimeConfigSnapshot({
    ...config,
    plugins: { entries: { "compact-handoff": { enabled: false } } },
  });
  await call("before_compaction", {}, "denied");
  assert.equal(await call("before_prompt_build", {}, "denied"), undefined);
  stageCheck((await snapshot()).all === branch.all, "denied overwrite");
  assert.ok(
    !prohibited.test(JSON.stringify(warnings)) &&
      warnings.every((v) => /^compact-handoff: [a-z-]+$/.test(v)),
  );
  console.log("PASS oversized, empty, denied; no stale fallback; diagnostics contain codes only");
  stage = "reset and branch context-only eligibility";
  runtime.setRuntimeConfigSnapshot(config);
  const longText = "文".repeat(75000);
  const activeLarge = (start) =>
    Array.from({ length: 7 }, (_, i) =>
      message("large" + i, i ? "large" + (i - 1) : start, longText, "assistant"),
    );
  for (const mode of ["clear", "retain", "branch"]) {
    const large = activeLarge(mode === "clear" ? "reset" : "parent");
    const base = [header, message("parent", null, "DISCARDED", "assistant")];
    const events =
      mode === "clear"
        ? [...base, reset("parent"), ...large]
        : mode === "retain"
          ? [...base, ...large, reset("large6", "large0")]
          : [
              header,
              message("parent", null, "shared", "assistant"),
              message("retired", "parent", "RETIRED-BRANCH"),
              ...large,
            ];
    events.push(message("last", mode === "retain" ? "reset" : "large6", user + " mode=" + mode));
    await writer.replaceTranscriptEvents(a, events);
    const previous = (await snapshot()).all;
    await early(a);
    stageCheck((await snapshot()).all === previous, "large reset window alone must not trigger");
    await setUsageA(308750);
    await early(a);
    await setUsageA(80000);
    const fresh = await snapshot();
    stageCheck(
      fresh.m.phase === "early" &&
        !fresh.m.bytesKnown &&
        fresh.m.thresholdProven === true &&
        fresh.text.includes("mode=" + mode),
      "reset context trigger with size diagnostics",
    );
    verify(fresh.text);
  }
  console.log(
    "PASS large visible payload skipped until 65% after clear, retained reset and branch; exact totals still unknown",
  );
  stage = "packed bridge and cold roundtrip";
  runtime.setRuntimeConfigSnapshot(config);
  const { verifyRoundtrip } = await import("./test_sqlite_roundtrip.mjs");
  await verifyRoundtrip({
    source,
    root,
    workspace: workspaceB,
    scope: b,
    entry,
    config,
    ext,
    store,
    writer,
    read,
    warnings,
  });
  assert.ok(!prohibited.test(JSON.stringify(warnings)));
  final = true;
} catch (e) {
  console.error(
    "FAIL stage=" +
      stage +
      " error=" +
      e.name +
      " code=" +
      (e.code ?? "none") +
      " line=" +
      e.stack?.match(/test_sqlite_host\.mjs:(\d+)/)?.[1] +
      " warnings=" +
      warnings
        .filter((w) => /^compact-handoff: [a-z-]+$/.test(w))
        .slice(-4)
        .join(","),
  );
  process.exitCode = 1;
} finally {
  try {
    if (closeFixture) {
      await closeFixture();
      await tsx.unregister();
      console.log("fixture handles closed");
    }
  } catch {
    console.error("FAIL stage=fixture-close");
    process.exitCode = 1;
  }
  let cleaned = 0;
  for (const { agentId, sessionKey, sessionId } of scopes.reverse()) {
    try {
      if (
        (await store.deleteSessionEntry({ agentId, sessionKey, expectedSessionId: sessionId })) &&
        !(await store.getSessionEntryAsync({ agentId, sessionKey, readConsistency: "latest" }))
      )
        cleaned++;
    } catch {
      process.exitCode = 1;
    }
  }
  console.log("scoped deletion + readback", cleaned, "of", scopes.length);
  if (!final || cleaned !== 2) process.exitCode = 1;
}

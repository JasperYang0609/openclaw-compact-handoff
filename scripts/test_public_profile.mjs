// Called only by the network-denied release test. No application profile,
// production credential, model, external gateway or service is needed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { unpack } from "./test_plugin_pack.mjs";
const e = process.env,
  root = e.CH_TEST_ROOT,
  state = e.OPENCLAW_STATE_DIR,
  file = e.OPENCLAW_CONFIG_PATH,
  pkg = e.HOST_PACKAGE;
assert.ok(
  e.CH_REAL_HOST === "1" &&
    e.CH_ISOLATED === "yes" &&
    root === e.HOME &&
    root === e.TMPDIR &&
    root === e.OPENCLAW_HOME &&
    file === root + "/test.json" &&
    state === root + "/.openclaw" &&
    /^\/private\/tmp\/ch-synthetic-[a-zA-Z0-9_-]+(?:\/public)?$/.test(root) &&
    (await fs.realpath(root)) === root &&
    ((await fs.stat(root)).mode & 0o077) === 0,
);
assert.ok(
  !Object.keys(e).some((k) => /(?:_TOKEN|API_KEY|_SECRET|PASSWORD|_PRIVATE_KEY|PROXY)$/i.test(k)),
);
process.chdir(root);
// Keep tsconfig aliases inside the host test tooling. A global tsx loader
// can silently redirect the plugin SDK to development sources.
const tsxEntry = createRequire(path.join(e.HOST_TEST_SOURCE, "package.json")).resolve(
  "tsx/esm/api",
);
const { register } = await import(pathToFileURL(tsxEntry));
const tsx = register({
  namespace: "host-fixture",
  tsconfig: path.join(e.HOST_TEST_SOURCE, "tsconfig.json"),
});
const source = (rel) =>
  tsx.import(pathToFileURL(path.join(e.HOST_TEST_SOURCE, "src", rel)).href, import.meta.url);
const require = createRequire(pkg + "/package.json");
const sdk = (name) => {
  const entry = require.resolve("openclaw/plugin-sdk/" + name);
  assert.ok(entry.startsWith(pkg + "/dist/plugin-sdk/"));
  return import(pathToFileURL(entry));
};
const hash = (b) => createHash("sha256").update(b).digest("hex");
const id = "compact-handoff",
  agentId = "sample",
  sessionId = "534063ab-8995-445a-812d-3b560722ac25",
  sessionKey = "agent:sample:discord:channel:111111111111111111";
const workspace = root + "/work",
  scope = { agentId, sessionKey, sessionId },
  marker = "MIGRATED-SAMPLE 必須保留的合成限制 🌊";
const absent = async (p) =>
  fs.stat(p).then(
    () => false,
    (x) => x.code === "ENOENT",
  );
for (const item of [state, file, workspace, root + "/payload"]) assert.ok(await absent(item));
const read = async (f) => JSON.parse(await fs.readFile(f, "utf8"));
let stage = "empty",
  imported = false,
  store,
  runner,
  notes = [];
const run = (bin, args, cwd = root, expect = 0) => {
  const q = spawnSync(bin, args, { cwd, env: e, encoding: "utf8", timeout: 55000, maxBuffer: 3e6 });
  assert.equal(q.status, expect, stage);
  return expect === 0 ? q.stdout : q.stderr + "\n" + q.stdout;
};
const cli = (args, expect) => run(process.execPath, [pkg + "/openclaw.mjs", ...args], root, expect);
const json = (text) => JSON.parse(text.slice(text.indexOf("{")));
const logger = {
  info: () => {},
  debug: () => {},
  error: () => {},
  warn: (x) => {
    const m = String(x).match(/compact-handoff: ([a-z-]+)/);
    if (m) notes.push(m[1]);
  },
};
try {
  stage = "clean-payload";
  const out = root + "/payload";
  await fs.mkdir(out, { mode: 0o700 });
  const { base, sha256 } = await unpack(out);
  console.log("verified package " + sha256);
  assert.deepEqual((await fs.readdir(base, { recursive: true })).sort(), [
    "LICENSE",
    "README.md",
    "dist",
    "dist/index.js",
    "openclaw.plugin.json",
    "package.json",
  ]);
  const dist = hash(await fs.readFile(base + "/dist/index.js"));
  const git = (...args) => run("git", args, base).trim();
  git("init", "-q", "--initial-branch=main");
  git("add", ".");
  git(
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "user.name=fixture",
    "commit",
    "--quiet",
    "-m",
    "fixture",
  );
  const revision = git("rev-parse", "HEAD"),
    spec = "git:./payload/package@" + revision;
  assert.match(revision, /^[0-9a-f]{40}$/);
  stage = "legacy-fixture";
  const dir = state + "/agents/sample/sessions";
  await fs.mkdir(dir, { mode: 0o700, recursive: true });
  await fs.mkdir(workspace, { mode: 0o700 });
  const initial = { agents: { ownership: "explicit", entries: { sample: { workspace } } } };
  await fs.writeFile(file, JSON.stringify(initial), { flag: "wx", mode: 0o600 });
  const now = new Date().toISOString(),
    old = dir + "/" + sessionId + ".jsonl";
  const rows = [
    { type: "session", version: 3, id: sessionId, timestamp: now, cwd: workspace },
    {
      type: "message",
      id: "ea41024d",
      parentId: null,
      timestamp: now,
      message: { role: "user", content: marker, timestamp: Date.now() },
    },
  ];
  await fs.writeFile(old, rows.map((v) => JSON.stringify(v) + "\n").join(""), {
    flag: "wx",
    mode: 0o600,
  });
  await fs.writeFile(
    dir + "/sessions.json",
    JSON.stringify({ [sessionKey]: { sessionId, sessionFile: old, updatedAt: Date.now() } }),
    { flag: "wx", mode: 0o600 },
  );
  for (const op of ["dry-run", "import", "inspect"]) {
    stage = "doctor-" + op;
    const result = json(
      cli(["doctor", "--session-sqlite", op, "--session-sqlite-agent", agentId, "--json"]),
    );
    assert.equal(result.targets.length, 1);
    const [r] = result.targets;
    if (op === "dry-run") {
      assert.equal(r.legacyEntries, 1);
      assert.equal(r.sqliteEntries, 0);
      assert.equal(r.validatedTranscriptEvents, rows.length);
    }
    if (op === "import") {
      imported = true;
      assert.equal(r.importedEntries, 1);
      assert.equal(r.importedTranscriptEvents, rows.length);
    }
    if (op === "inspect") {
      assert.equal(r.legacyEntries, 0);
      assert.equal(r.sqliteEntries, 1);
    }
  }
  assert.ok(await absent(old));
  console.log(
    "PASS Doctor dry-run, import and inspect: one synthetic legacy identity, two events; no legacy file left active",
  );
  // Only a brand new, exact local test repository enters this noninteractive
  // fixture. --force acknowledges its source; never replace another install.
  stage = "no-consent";
  assert.ok(!(await read(file)).plugins?.entries?.[id]);
  assert.match(cli(["plugins", "install", spec, "--force"], 1), /requires capability consent/i);
  assert.ok(!(await read(file)).plugins?.entries?.[id]);
  stage = "git-install";
  cli(["plugins", "install", spec, "--force", "--accept-capabilities"]);
  const config = await read(file);
  assert.deepEqual(config.agents, initial.agents);
  assert.equal(config.plugins.entries[id].enabled, true);
  assert.equal(config.plugins.entries[id].hooks, undefined);
  stage = "inspect";
  const j = json(cli(["plugins", "inspect", id, "--runtime", "--json"])),
    record = j.plugin;
  assert.ok(record.activated && record.enabled && record.status === "loaded");
  assert.equal(record.trust?.conversationAccessAccepted, true);
  assert.equal(record.version, (await read(base + "/package.json")).version);
  assert.equal(j.typedHooks.length, 6);
  assert.equal(j.diagnostics.length, 0);
  const data = JSON.stringify(j);
  assert.ok(
    data.includes(revision) &&
      [
        "before_compaction",
        "after_compaction",
        "before_prompt_build",
        "agent_turn_prepare",
        "llm_input",
        "agent_end",
        "message:preprocessed",
        "agent:bootstrap",
      ].every((x) => data.includes(x)),
  );
  assert.ok((await fs.realpath(record.source)).startsWith(root + "/"));
  assert.equal(hash(await fs.readFile(record.source)), dist);
  console.log(
    "PASS Git fixture refused without consent, loaded 6+2 on acceptance without hook settings; clean tree " +
      git("rev-parse", "HEAD^{tree}"),
  );
  stage = "git-preview";
  const pinned = await fs.readFile(file, "utf8");
  const preview = cli(["plugins", "update", id, "--dry-run"]);
  assert.ok(preview.includes(id) && !/failed|not installed|untracked|error:/i.test(preview));
  assert.equal(await fs.readFile(file, "utf8"), pinned);
  const afterPreview = json(cli(["plugins", "inspect", id, "--runtime", "--json"]));
  assert.ok(JSON.stringify(afterPreview).includes(revision));
  assert.equal(hash(await fs.readFile(afterPreview.plugin.source)), dist);
  console.log("PASS tracked Git update preview retained the exact revision, config and entry");
  stage = "scoped-read";
  const runtime = await sdk("runtime-config-snapshot");
  await runtime.captureRuntimeConfigAsyncReader()();
  runtime.setRuntimeConfigSnapshot(config);
  store = await sdk("session-store-runtime");
  const visible = await sdk("context-engine-transcript-runtime");
  const page = await visible.readSessionTranscriptVisibleMessageDelta({
    ...scope,
    start: "reset-window",
    maxMessages: 2,
    maxBytes: 32768,
  });
  assert.ok(
    page.kind === "page" &&
      !page.hasMore &&
      page.entries.length === 1 &&
      page.entries[0].message.content === marker,
  );
  stage = "loader";
  const snapshot = await source("plugin-sdk/runtime-config-snapshot.ts");
  snapshot.setRuntimeConfigSnapshot(config);
  // The source loader's `dist` preference resolves its own checkout SDK,
  // not the CLI installation. Publish the same unmodified installer snapshot
  // in both test runtimes, as a real Gateway would for its single generation.
  const hostSDK = createRequire(path.join(e.HOST_TEST_SOURCE, "package.json"));
  const moduleFor = (name) => hostSDK.resolve("openclaw/plugin-sdk/" + name);
  for (const sub of [
    "runtime-config-snapshot",
    "context-engine-transcript-runtime",
    "session-store-runtime",
    "plugin-entry",
    "agent-scope-runtime",
  ]) {
    const file = moduleFor(sub);
    assert.ok(file.startsWith(e.HOST_TEST_SOURCE + "/dist/plugin-sdk/"));
    assert.equal(
      hash(await fs.readFile(file)),
      hash(await fs.readFile(require.resolve("openclaw/plugin-sdk/" + sub))),
    );
  }
  const loaderSnapshot = await import(pathToFileURL(moduleFor("runtime-config-snapshot")));
  loaderSnapshot.setRuntimeConfigSnapshot(config);
  const { loadOpenClawPlugins } = await source("plugins/loader.ts");
  const { createHookRunner } = await source("plugins/hooks.ts");
  const registry = loadOpenClawPlugins({
    cache: false,
    pluginSdkResolution: "dist",
    onlyPluginIds: [id],
    config,
    workspaceDir: workspace,
    logger,
  });
  const active = registry.plugins.filter((p) => p.id === id);
  assert.equal(active.length, 1);
  assert.equal(active[0].status, "loaded");
  assert.equal(active[0].trust?.conversationAccessAccepted, true);
  assert.equal(registry.typedHooks.filter((p) => p.pluginId === id).length, 6);
  runner = createHookRunner(registry, { logger, catchErrors: false });
  const turn = (runId) => ({
    ...scope,
    runId,
    workspaceDir: workspace,
    turnTainted: false,
    trigger: "user",
  });
  const next = turn("next"),
    input = { prompt: "next", messages: [] };
  stage = "safe-notification";
  await runner.runAfterCompaction({ messageCount: 2, compactedCount: 1 }, turn("first"));
  const folder = workspace + "/memory/session_handoffs/managed-v1";
  assert.ok(await absent(folder));
  stage = "prompt";
  const result = await runner.runBeforePromptBuild(input, next);
  const body = result?.prependContext;
  assert.ok(
    typeof body === "string" &&
      body.includes(marker) &&
      body.match(/<compact-handoff /g)?.length === 1,
  );
  const dirs = await fs.readdir(folder);
  assert.equal(dirs.length, 1);
  const index = folder + "/" + dirs[0] + "/index.json";
  const manifest = await read(index);
  assert.equal(manifest.observedAtPrompt, true);
  assert.equal(manifest.summaryAudit, "summary-unavailable");
  assert.equal(manifest.attempts.length, 1);
  stage = "confirmation";
  await runner.runLlmInput(
    {
      runId: "next",
      sessionId,
      prompt: body,
      provider: "fixture",
      model: "fixture",
      historyMessages: [],
    },
    next,
  );
  await runner.runAgentEnd({ messages: [], success: true }, next);
  assert.equal((await read(index)).settled, true);
  assert.ok(!(await runner.runBeforePromptBuild(input, turn("repeat")))?.prependContext);
  // Test accounting, not a native compaction: only the fixture may modify
  // this one synthetic session. The installed code is an observer throughout.
  stage = "late-count";
  const setCount = async (compactionCount) => {
    const updated = await store.applySessionEntryPatch({
      agentId,
      sessionKey,
      expected: { sessionId },
      patch: { compactionCount },
    });
    assert.equal(updated?.compactionCount, compactionCount);
  };
  await setCount(1);
  assert.ok(!(await runner.runBeforePromptBuild(input, turn("late")))?.prependContext);
  assert.equal((await read(index)).generation, manifest.generation);
  stage = "new-visible-evidence";
  const { appendTranscriptMessageSync } = await source("config/sessions/session-accessor.ts");
  const newMarker = "SYNTHETIC-COUNT 核對下一個欄位";
  const added = appendTranscriptMessageSync(scope, {
    eventId: "fbed1234",
    parentId: rows[1].id,
    message: { role: "user", content: newMarker, timestamp: Date.now() },
  });
  assert.ok(added.ok && added.value?.appended === true);
  const { closeOpenClawAgentDatabasesAsync } = await source("state/openclaw-agent-db.ts");
  const { closeOpenClawStateDatabaseAsync } = await source("state/openclaw-state-db.ts");
  await closeOpenClawAgentDatabasesAsync(root);
  await closeOpenClawStateDatabaseAsync();
  stage = "incomplete-notification";
  await runner.runAfterCompaction(
    { messageCount: -1, compactedCount: -1 },
    { ...scope, workspaceDir: workspace },
  );
  assert.ok(!(await runner.runBeforePromptBuild(input, turn("unchanged")))?.prependContext);
  stage = "accounting-only";
  await setCount(2);
  const accounted = turn("accounted");
  const recaptured = (await runner.runBeforePromptBuild(input, accounted))?.prependContext;
  assert.ok(
    recaptured?.includes(newMarker) && recaptured.match(/<compact-handoff /g)?.length === 1,
  );
  const again = await read(index);
  assert.notEqual(again.generation, manifest.generation);
  assert.ok(again.observedAtPrompt && again.summaryAudit === "summary-unavailable");
  await runner.runLlmInput(
    {
      runId: accounted.runId,
      sessionId,
      prompt: recaptured,
      provider: "fixture",
      model: "fixture",
      historyMessages: [],
    },
    accounted,
  );
  await runner.runAgentEnd({ messages: [], success: true }, accounted);
  assert.equal((await read(index)).settled, true);
  assert.ok(!(await runner.runBeforePromptBuild(input, turn("repeat-count")))?.prependContext);
  console.log(
    "PASS synthetic accounting: late count deduplicated, incomplete signal ignored, increase re-read new evidence once",
  );
  stage = "revoked";
  const prior = await fs.readFile(index, "utf8");
  const revoked = structuredClone(config);
  revoked.plugins.entries[id].hooks = { allowConversationAccess: false };
  runtime.setRuntimeConfigSnapshot(revoked);
  snapshot.setRuntimeConfigSnapshot(revoked);
  loaderSnapshot.setRuntimeConfigSnapshot(revoked);
  await runner.runAfterCompaction({ messageCount: 2, compactedCount: 1 }, turn("after-revoke"));
  assert.ok(!(await runner.runBeforePromptBuild(input, turn("denied")))?.prependContext);
  assert.equal(await fs.readFile(index, "utf8"), prior);
  assert.ok(notes.includes("denied"));
  console.log(
    "PASS installed non-engine observer: actual hook runner with synthetic notification, scoped prompt, matching input and end, no replay, veto honored",
  );
} catch (err) {
  console.error(
    "FAIL stage=" +
      stage +
      " error=" +
      err.name +
      " code=" +
      (err.code ?? "unknown") +
      " line=" +
      err.stack?.match(/test_public_profile\.mjs:(\d+)/)?.[1] +
      " frame=" +
      (err.stack?.split("\n")[1]?.match(/at ([a-zA-Z0-9_.]+)/)?.[1] ?? "unknown") +
      " reasons=" +
      notes.slice(-4).join(","),
  );
  process.exitCode = 1;
} finally {
  await tsx.unregister();
  if (imported) {
    try {
      store ??= await sdk("session-store-runtime");
      const removed = await store.deleteSessionEntry({
        agentId,
        sessionKey,
        expectedSessionId: sessionId,
      });
      assert.ok(
        removed &&
          !(await store.getSessionEntryAsync({ agentId, sessionKey, readConsistency: "latest" })),
      );
      console.log("PASS migrated session deletion and readback 1 of 1");
    } catch {
      console.error("FAIL stage=public-cleanup");
      process.exitCode = 1;
    }
  }
}

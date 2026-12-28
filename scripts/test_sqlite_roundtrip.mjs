// Additional release assertions only. The fixture is created by the isolated
// host suite. No host source/test dependency may enter the built extension.
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
export async function verifyRoundtrip({
  source,
  root,
  workspace,
  scope,
  entry,
  config,
  ext,
  store,
  writer,
  read,
  warnings,
}) {
  let stage = "setup";
  try {
    const { agentId, sessionKey, sessionId } = scope;
    assert.equal(process.env.CH_ISOLATED, "yes");
    assert.equal(process.env.CH_TEST_ROOT, root);
    assert.equal(root, process.env.HOME);
    assert.equal(await fs.realpath(root), root);
    assert.ok(/^\/private\/tmp\/ch-synthetic-[a-zA-Z0-9_-]+$/.test(root));
    assert.equal(workspace, path.join(root, "work-b"));
    assert.equal(agentId, "other");
    const events = [],
      queue = [];
    let registered;
    const register = () => {
      const handlers = new Map();
      const on = (name, fn) => {
        assert.ok(!handlers.has(name));
        handlers.set(name, fn);
      };
      ext.register({
        config,
        runtime: {
          version: "2026.12.15",
          agent: {
            resolveAgentWorkspaceDir: (_, id) => config.agents.entries[id].workspace,
            session: store,
          },
        },
        logger: { warn: (code) => warnings.push(code) },
        on,
        registerHook: (names, fn) => names.forEach((n) => on(n, fn)),
        agent: {
          events: {
            emitAgentEvent: (v) => {
              events.push(v);
              return { emitted: true };
            },
          },
        },
        session: {
          workflow: {
            enqueueNextTurnInjection: (q) => {
              queue.push(q);
              return {
                enqueued: queue.length === 2,
                id: q.idempotencyKey,
                sessionKey: q.sessionKey,
              };
            },
          },
        },
      });
      assert.equal(handlers.size, 8);
      registered = handlers;
    };
    register();
    const ctx = (runId) => ({ ...scope, workspaceDir: workspace, runId, trigger: "user" });
    const call = (name, run, ev = {}) => registered.get(name)(ev, ctx(run));
    const get = () => read(workspace);
    stage = "project";
    const dir = path.join(workspace, "memory/project_states"),
      dest = path.join(dir, "example");
    await fs.mkdir(dest, { recursive: true, mode: 0o700 });
    const save = (file, obj) =>
      fs.writeFile(file, JSON.stringify({ schema_version: 1, ...obj }), {
        mode: 0o600,
        flag: "wx",
      });
    await save(path.join(dir, "registry.json"), {
      sessions: { [sessionKey]: { project: "example" } },
    });
    await save(path.join(dest, "ACTIVE_TASK_STATE.json"), {
      project: "example",
      active_task_id: "ticket-42",
    });
    await save(path.join(dest, "PROJECT_GATES.json"), { project: "example" });
    const bootstrapFiles = [];
    await registered.get("agent:bootstrap")({
      type: "agent",
      action: "bootstrap",
      sessionKey,
      context: { ...ctx("boot"), bootstrapFiles },
    });
    assert.equal(bootstrapFiles.length, 1);
    assert.equal(bootstrapFiles[0].name, "PROJECT_RECOVERY.md");
    assert.ok(
      bootstrapFiles[0].content.includes("ticket-42") && !bootstrapFiles[0].content.includes("B9"),
    );
    stage = "system-ack";
    const first = await call("before_prompt_build", "first", { messages: [], prompt: "preview" });
    assert.ok(first?.prependContext.includes("B9"));
    await call("agent_end", "first", { success: true });
    await call("llm_input", "first", { runId: "first", systemPrompt: first.prependContext });
    assert.equal((await get()).m.settled, true);
    stage = "queue";
    await call("before_compaction", "capture", { messageCount: 1 });
    for (const run of ["one", "two"]) {
      assert.ok((await call("before_prompt_build", run))?.prependContext);
      await call("agent_end", run, { success: false });
    }
    assert.equal(events.length, 1);
    assert.equal(queue.length, 1);
    assert.equal((await get()).m.notice.nextTurnInjectionStatus, "host-unconfirmed");
    register();
    assert.equal(await call("before_prompt_build", "later"), undefined);
    assert.equal(events.length, 1);
    assert.equal(queue.length, 2);
    assert.equal(queue[0].idempotencyKey, queue[1].idempotencyKey);
    assert.ok(
      !JSON.stringify([queue[0].text, queue[0].metadata, events[0].data]).includes("B9 unrelated"),
    );
    await call("agent_turn_prepare", "drain", {
      queuedInjections: [{ pluginId: "compact-handoff", id: queue[0].idempotencyKey }],
    });
    assert.equal((await get()).m.notice.nextTurnInjectionStatus, "drained-for-turn");
    console.log(
      "PASS packed bridge: project-only bootstrap, late system ACK, 2 attempts, one event, restart with same key, drain (route doubles)",
    );
    stage = "cold-fixture";
    const dbApi = await source("state/openclaw-agent-db.ts");
    const opts = { agentId };
    const dbPath = dbApi.resolveOpenClawAgentSqlitePath(opts);
    assert.ok(dbPath.startsWith(root + "/"));
    assert.equal(await fs.realpath(dbPath), dbPath);
    const db = dbApi.openOpenClawAgentDatabase(opts);
    assert.equal(db.path, dbPath);
    const { requireNativeSqliteDatabase } = await source("test-utils/native-sqlite.ts");
    const { setTranscriptActivity } = await source(
      "config/sessions/session-cold-storage.test-support.ts",
    );
    const { runSessionColdStorageMaintenance, restoreSessionColdTranscript } = await source(
      "config/sessions/session-cold-storage.ts",
    );
    const { readSessionColdTranscript } = await source(
      "config/sessions/session-cold-storage-state.ts",
    );
    const { resolveSessionColdArchivePath } = await source(
      "config/sessions/session-cold-storage-codec.ts",
    );
    const { waitForSessionTranscriptIndexReconcile } = await source(
      "config/sessions/session-transcript-reconcile.ts",
    );
    const { replaceSessionEntry } = await source(
      "config/sessions/session-accessor.sqlite-entry.ts",
    );
    const items = Array.from({ length: 155 }, (_, n) => ({
      type: "message",
      id: `c${n}`,
      parentId: n ? `c${n - 1}` : null,
      timestamp: new Date(100 + n).toISOString(),
      message: {
        role: n === 154 ? "user" : "assistant",
        content: n === 154 ? "COLD-73 日本語測試🌊" : "界".repeat(3300),
      },
    }));
    const expected = items.reduce((n, x) => n + Buffer.byteLength(JSON.stringify(x)), 0);
    assert.ok(expected >= 1500000);
    await writer.replaceTranscriptEvents(scope, items);
    await waitForSessionTranscriptIndexReconcile(opts);
    await replaceSessionEntry(scope, { ...entry(sessionId, 500), updatedAt: 1 });
    setTranscriptActivity(opts, sessionId);
    stage = "compressed-metadata";
    // Aggregate assertion over this disposable fixture only. No raw payloads,
    // writes or state path selection in the plugin. All rows came from the host.
    const metadata = () =>
      requireNativeSqliteDatabase(db.db)
        .prepare(
          "SELECT COUNT(*) AS n, COUNT(event_json) AS plain, COUNT(event_zstd) AS compressed, COUNT(navigation_json) AS navigated, COUNT(event_utf8_bytes) AS lengths, SUM(event_utf8_bytes) AS original FROM transcript_events WHERE session_id = ?",
        )
        .get(sessionId);
    const hot = metadata();
    assert.equal(hot.n, items.length);
    assert.ok(hot.compressed > 0 && hot.plain > 0);
    assert.equal(hot.plain + hot.compressed, items.length);
    assert.equal(hot.lengths, items.length);
    assert.equal(hot.original, expected);
    assert.equal(
      (await store.readTranscriptStatsAsync(scope)).sizeBytes,
      expected + items.length - 1,
    );
    console.log(
      `PASS encoded: ${hot.compressed} compressed / ${hot.n} rows, original ${hot.original} UTF-8 bytes excluding separators`,
    );
    stage = "archive";
    const confined = () => {
      assert.equal(process.env.HOME, root);
      assert.ok(db.path.startsWith(root + "/"));
    };
    const result = await runSessionColdStorageMaintenance({
      config: {
        agents: { ownership: "explicit", entries: { [agentId]: { workspace } } },
        session: { store: db.path, maintenance: { coldStorage: { enabled: true, afterDays: 30 } } },
      },
      assertCurrent: confined,
    });
    assert.equal(result.archivedTranscripts, 1);
    const desc = readSessionColdTranscript(db.db, sessionId);
    assert.equal(desc?.storage, "file");
    // Like the host's own cold-storage tests, assert zero HOT payloads,
    // not zero rows: the current schema deliberately retains navigation.
    const cold = metadata();
    assert.equal(cold.n, items.length);
    assert.equal(cold.navigated, items.length);
    assert.equal(cold.plain, 0);
    assert.equal(cold.compressed, 0);
    assert.equal(cold.lengths, items.length);
    assert.equal(cold.original, expected);
    assert.equal(desc.event_count, items.length);
    assert.equal(desc.raw_bytes, expected + items.length - 1);
    const file = resolveSessionColdArchivePath(db.path, desc.archive_name);
    assert.ok(file.startsWith(root + "/"));
    assert.equal(await fs.realpath(file), file);
    const info = await fs.lstat(file);
    assert.ok(info.isFile() && info.nlink === 1 && (info.mode & 0o077) === 0);
    assert.equal(info.size, desc.archive_bytes);
    assert.ok(info.size > 0 && info.size < expected);
    console.log(
      `PASS cold metadata: ${cold.navigated} navigation rows, zero hot payloads, ${desc.raw_bytes} raw bytes with separators`,
    );
    stage = "absent-archive";
    const missing = file + ".test-offline";
    const prior = (await get()).all;
    await fs.rename(file, missing);
    try {
      await call("before_compaction", "not-readable", { messageCount: 155 });
      assert.equal((await get()).all === prior, true);
      assert.equal(await call("before_prompt_build", "not-readable"), undefined);
    } finally {
      await fs.rename(missing, file);
    }
    assert.deepEqual(metadata(), cold);
    assert.deepEqual(readSessionColdTranscript(db.db, sessionId), desc);
    console.log("PASS cold archive unavailable: no new committed state or stale injection");
    // Test the actual host restore worker with a same-size invalid archive.
    // Never edit the file it produced. Keep that original aside under the
    // already verified private fixture root; restore it even on failure.
    stage = "corrupt-archive";
    const broken = file + ".test-broken";
    await fs.rename(file, missing);
    try {
      await fs.writeFile(file, Buffer.alloc(info.size), { flag: "wx", mode: 0o600 });
      try {
        await assert.rejects(restoreSessionColdTranscript(scope), /failed verification/);
        const count = warnings.length,
          start = performance.now();
        await call("before_compaction", "corrupt-source", { messageCount: items.length });
        assert.ok(performance.now() - start < 6000);
        assert.ok(
          warnings.length > count &&
            warnings.slice(count).every((v) => /^compact-handoff: [a-z-]+$/.test(v)),
        );
        assert.equal(await call("before_prompt_build", "corrupt-next"), undefined);
        assert.equal((await get()).all === prior, true);
        assert.deepEqual(metadata(), cold);
        assert.deepEqual(readSessionColdTranscript(db.db, sessionId), desc);
      } finally {
        await fs.rename(file, broken);
      }
    } finally {
      await fs.rename(missing, file);
    }
    assert.equal((await fs.lstat(file)).ino, info.ino);
    console.log(
      "PASS corrupt cold archive: host worker rejects invalid bytes, bounded refusal, no stale writes or prompt",
    );
    stage = "cold-read";
    assert.equal(
      (await store.readTranscriptStatsAsync(scope)).sizeBytes,
      expected + items.length - 1,
    );
    const coldEarly = () => registered.get("message:preprocessed")({
      type: "message",
      action: "preprocessed",
      sessionKey,
      context: { ...ctx("cold-save") },
    });
    await coldEarly();
    assert.equal((await get()).all === prior, true);
    await replaceSessionEntry(scope, { ...entry(sessionId, 308750), updatedAt: 1 });
    await coldEarly();
    const snap = await get();
    assert.equal(snap.m.phase, "early");
    assert.equal(snap.m.bytesKnown, true);
    assert.ok(snap.text.includes("COLD-73 日本語測試🌊") && !snap.text.includes("B9 unrelated"));
    stage = "restore";
    await restoreSessionColdTranscript(scope);
    await waitForSessionTranscriptIndexReconcile(opts);
    assert.equal(readSessionColdTranscript(db.db, sessionId), undefined);
    const restored = metadata();
    assert.equal(restored.original, expected);
    assert.equal(restored.n, items.length);
    assert.equal(restored.plain + restored.compressed, items.length);
    assert.equal(restored.lengths, items.length);
    // Fixture control only: compare the *restored hot* records to the exact
    // 155 generated inputs, after the packaged extension has done its read.
    const { loadSessionTranscriptEvents } = await source(
      "config/sessions/session-transcript-events.ts",
    );
    const actual = await loadSessionTranscriptEvents(scope);
    assert.equal(actual.length, items.length);
    assert.ok(actual.every((row, i) => JSON.stringify(row) === JSON.stringify(items[i])));
    console.log(
      "PASS host cold roundtrip: high bytes skipped until 65%, scoped content recovered, original length verified after restore",
    );
  } catch (e) {
    console.error(
      `FAIL stage=extra-${stage} code=${e.code ?? e.name} at=${e.stack?.match(/test_sqlite_roundtrip\.mjs:(\d+)/)?.[1]}`,
    );
    throw e;
  }
}

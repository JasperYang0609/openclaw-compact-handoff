import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createHandoff,
  pressure,
  shouldSave,
  readWindow,
  exactWindowBytes,
} from "../plugin/src/managed.mjs";

const key = "agent:one:discord:channel:111";
const sensor = (used, limit = 475000) => ({
  totalTokensFresh: true,
  totalTokensVersion: 2,
  totalTokens: used,
  contextTokens: limit,
  contextTokensSource: "runtime",
  model: "sample",
  modelProvider: "demo",
  agentHarnessId: "openclaw",
});
const opts = { modelProviderId: "demo", modelId: "sample" };
const record = (id, role, content, extra = {}) => ({
  entryId: "m" + id,
  seq: id,
  parentId: id === 1 ? null : "m" + (id - 1),
  role,
  message: { role, content, ...extra },
});
const prompt = "A7 使用藍色。限制：只測試不發布。下一步：核對兩個欄位。🌍";
const fake = "FAKE_BANNED_VALUE_83";
const base = () => [
  record(1, "user", prompt, { provenance: { kind: "external_user" } }),
  record(2, "assistant", "已確認限制，尚未核對。"),
  record(3, "toolResult", "TOOL_NOISE"),
  record(4, "user", "FORWARDED", { provenance: { kind: "inter_session" } }),
  record(5, "user", "/compact"),
  record(6, "user", "# Current Session Handoff — Compact Safe\nOLD-DO-NOT-USE"),
  record(7, "assistant", "api_key=" + fake),
];
const entry = () => ({ sessionId: "s1", updatedAt: 100, ...sensor(310000) });
const page = (entries, cursor = "p", hasMore = false) => ({
  kind: "page",
  entries,
  hasMore,
  cursor,
  serializedBytes: entries.reduce((n, e) => n + Buffer.byteLength(JSON.stringify(e)) + 1, 0),
});
const no = /OLD-DO-NOT-USE|B9|FORWARDED|TOOL_NOISE|FAKE_BANNED_VALUE_83|retired-secret/;
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "compact-managed-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const workspaceDir = await fs.realpath(dir);
  const state = {
    e: entry(),
    rows: base(),
    epoch: "a",
    clock: 2e12,
    access: true,
    warnings: [],
    calls: 0,
  };
  const ctx = {
    sessionKey: key,
    agentId: "one",
    sessionId: "s1",
    workspaceDir,
    runId: "run-a",
    ...opts,
  };
  const sdk = {
    getSessionEntryAsync: async ({ sessionKey, agentId }) =>
      sessionKey === key && agentId === "one" ? state.e : undefined,
    getSessionEntryByIdAsync: async () => ({ entry: state.e, sessionKey: state.otherKey ?? key }),
    readTranscriptStatsAsync: async () => ({
      eventCount: state.rows.length,
      maxSeq: state.rows.length,
      sizeBytes: page(state.rows).serializedBytes - 1,
    }),
    parseSqliteSessionFileMarker: (s) =>
      s === "sqlite:bound"
        ? { agentId: "one", sessionId: "s1", storePath: "/not-a-file" }
        : undefined,
    readSessionTranscriptVisibleMessageDelta: async ({
      cursor,
      start,
      sessionId,
      sessionKey,
      agentId,
      maxMessages,
    }) => {
      state.calls++;
      assert.equal(sessionId, "s1");
      assert.equal(sessionKey, key);
      assert.equal(agentId, "one");
      assert.equal(start, "reset-window");
      if (state.read) return state.read();
      const n = cursor ? Number(cursor.split(":")[1]) : 0;
      if (cursor && cursor !== `${state.epoch}:${n}`)
        return { kind: "reset", reason: "session_reset" };
      const end = Math.min(state.rows.length, n + maxMessages);
      return page(state.rows.slice(n, end), `${state.epoch}:${end}`, end < state.rows.length);
    },
  };
  const make = () =>
    createHandoff({
      sdk,
      workspace: () => workspaceDir,
      allowed: () => state.access,
      now: () => state.clock,
      warning: (code) => state.warnings.push(code),
      deadlineMs: 1200,
    });
  const fire = (kind, e = {}, c = {}, bridge = make()) => bridge(kind, e, { ...ctx, ...c });
  const all = async () => {
    const root = path.join(workspaceDir, "memory/session_handoffs");
    const names = await fs.readdir(root, { recursive: true }).catch(() => []);
    return (
      await Promise.all(
        names
          .filter((n) => n.endsWith(".json") || n.endsWith(".md"))
          .sort()
          .map((n) => fs.readFile(path.join(root, n), "utf8")),
      )
    ).join("\n");
  };
  return { fire, ctx, state, sdk, make, all, dir: workspaceDir };
}

test("Large transcripts never trigger early capture or history reads below 65% or without trusted usage", async (t) => {
  const { fire, state, sdk, all } = await fixture(t);
  state.rows.push(record(8, "assistant", "文".repeat(500001)));
  assert.ok((await sdk.readTranscriptStatsAsync()).sizeBytes > 1_500_000);
  let statsReads = 0;
  const readStats = sdk.readTranscriptStatsAsync;
  sdk.readTranscriptStatsAsync = async () => { statsReads++; return readStats(); };
  for (const change of [{ totalTokens: 308749 }, { totalTokens: 400000, totalTokensFresh: false }]) {
    Object.assign(state.e, change);
    await fire("early");
    assert.equal(await all(), "");
    assert.equal(state.calls, 0);
    assert.equal(statsReads, 0);
  }
});

test("T04–06 only a trusted fresh runtime ratio qualifies; byte counts remain diagnostic", () => {
  for (const size of [1499999, 1500000, 1500001, undefined]) {
    assert.equal(shouldSave({}, size, {}, 2e12, true).save, false);
    assert.equal(shouldSave({ ratio: 0.64999 }, size, {}, 2e12, true).save, false);
  }
  for (const [used, limit, pass] of [
    [308749, 475000, false],
    [308750, 475000, true],
    [167959, 258400, false],
    [167960, 258400, true],
  ])
    assert.equal(shouldSave(pressure(sensor(used, limit), opts), undefined, {}, 2e12).save, pass);
  for (const d of [
    { totalTokensFresh: false },
    { totalTokensVersion: 1 },
    { contextTokensSource: "unknown" },
    { totalTokens: Infinity },
    { contextTokens: 0 },
    { model: "other" },
  ])
    assert.equal(pressure({ ...sensor(400000), ...d }, opts).ratio, undefined);
  assert.equal(pressure(sensor(0), opts).ratio, 0);
  assert.equal(shouldSave({ ratio: 0.65 }, 0, {}, 2e12).reason, "pressure");
  const stats = { eventCount: 3, maxSeq: 3, sizeBytes: 1500002 };
  assert.equal(exactWindowBytes(stats, stats, 3, 1500003), 1500000);
  assert.equal(exactWindowBytes(stats, stats, 2, 1500003), undefined);
  assert.equal(exactWindowBytes(stats, { ...stats, maxSeq: 6 }, 3, 1500003), undefined);
});
test("T07 monotonic throttle, clock rollback, direction and hard floor", () => {
  const high = { at: 2e12, used: 360000, bucket: "high", observed: "high" },
    soft = { ...high, bucket: "soft", observed: "soft" };
  for (const [last, dt, n, yes] of [
    [high, 299999, 390000, false],
    [high, 300000, 370000, true],
    [high, 300000, 369999, false],
    [high, 1200000, 310000, false],
    [soft, 299999, 360000, false],
    [soft, 300000, 360000, true],
    [soft, 1199999, 310000, false],
    [soft, 1200000, 310000, true],
    [soft, -1, 310000, true],
  ])
    assert.equal(shouldSave(pressure(sensor(n), opts), undefined, last, 2e12 + dt).save, yes);
});
test("T02/03/13/16/17 before, after, one envelope, matching confirmation and successful settlement", async (t) => {
  const { fire, state, all } = await fixture(t);
  await fire("before", {
    sessionFile: "sqlite:bound",
    messages: [{ role: "user", content: "B9" }],
  });
  assert.match(await all(), /A7/);
  await fire("after", { compactedCount: 3 });
  assert.match(await all(), /summary-unavailable/);
  assert.doesNotMatch(await all(), no);
  assert.equal(await fire("prepare"), undefined);
  const c = { runId: "next" };
  let inj = (await fire("prompt", {}, c))?.prependContext;
  assert.ok(inj?.includes(prompt));
  assert.doesNotMatch(inj, no);
  assert.ok(inj.length <= 10000);
  assert.equal(await fire("prompt", {}, c), undefined);
  await fire("input", { runId: "wrong", sessionId: "s1", prompt: inj }, c);
  await fire("end", { success: true, runId: "next" }, c);
  assert.doesNotMatch(await all(), /"settled":true/);
  const c2 = { runId: "retry" },
    retry = (await fire("prompt", {}, c2))?.prependContext;
  assert.ok(retry);
  assert.notEqual(inj, retry);
  await fire("input", { sessionId: "s1", runId: "retry", prompt: retry + "\nquestion" }, c2);
  await fire("end", { success: true, runId: "retry" }, c2);
  assert.match(await all(), /"settled":true/);
  const done = await all();
  await fire("end", { success: true, runId: "retry" }, c2);
  assert.equal(await all(), done);
  assert.equal(await fire("prompt", {}, { runId: "other" }), undefined);
  assert.doesNotMatch(JSON.stringify(state.warnings), no);
});
test("T08/09/12 revocation, rotation, mismatched key, symlink, incognito and reset fail closed", async (t) => {
  const { fire, state, all, dir } = await fixture(t);
  for (const c of [
    { sessionId: "other" },
    { agentId: "two" },
    { sessionKey: key + "9" },
    { workspaceDir: path.dirname(dir) },
    { incognito: true },
    {
      hookInvocation: {
        assertActive() {
          throw Error("retired-secret");
        },
      },
    },
  ])
    await fire("before", {}, c);
  state.e.incognito = true;
  await fire("before");
  delete state.e.incognito;
  state.otherKey = key + "9";
  await fire("before");
  delete state.otherKey;
  await fire("before", { sessionFile: "file:///not/sqlite" });
  assert.equal(await all(), "");
  state.read = () => {
    state.access = false;
    return page(base());
  };
  await fire("before");
  assert.equal(await all(), "");
  state.access = true;
  delete state.read;
  await fire("before");
  const prior = await all();
  assert.match(prior, /A7/);
  state.epoch = "b";
  assert.equal(await fire("prompt", {}, { runId: "new" }), undefined);
  state.e.sessionId = "s2";
  assert.equal(await fire("prompt", {}, { runId: "new" }), undefined);
  assert.equal(await all(), prior);
});
test("T11/19 missing, busy, denied, malformed or stalled cursors do not replace a valid snapshot", async (t) => {
  const { fire, state, all } = await fixture(t);
  await fire("before");
  const prior = await all();
  assert.match(prior, /A7/);
  for (const r of [
    () => ({ kind: "reset", reason: "generation_mismatch" }),
    () => ({ kind: "unavailable", reason: "projection_rebuilding" }),
    () => ({ kind: "missing" }),
    () => page([]),
    () => page([], "same", true),
    () => ({ ...page([]), requiredBytes: 3000000 }),
    () => page(base(), "same", true),
    () => {
      throw Error("retired-secret");
    },
    () => page([record(1, "toolResult", "B9")]),
  ]) {
    state.read = r;
    await fire("after", { compactedCount: 1 });
    assert.equal(await all(), prior);
    assert.equal(await fire("prompt", {}, { runId: "retry" }), undefined);
  }
  assert.doesNotMatch(JSON.stringify(state.warnings), no);
  assert.ok(state.calls < 60);
});
test("T16 fragments and late previous inputs fail; at most two attempts and one terminal warning", async (t) => {
  const { fire, state, all } = await fixture(t);
  await fire("before");
  for (const id of ["b", "c"]) {
    const c = { runId: id };
    const inj = (await fire("prompt", {}, c)).prependContext;
    await fire("input", { runId: id, sessionId: "s1", prompt: inj.slice(1) }, c);
    await fire("end", { runId: id, success: true }, c);
  }
  for (const id of ["d", "e"]) assert.equal(await fire("prompt", {}, { runId: id }), undefined);
  assert.doesNotMatch(await all(), /"settled":true/);
  assert.equal(state.warnings.filter((s) => s === "handoff-unconfirmed").length, 1);
});

test("T04/10 real zero-based raw sequence vs one-based ordinal; reject incomplete, switched or stale metrics", () => {
  const stable = { eventCount: 159, maxSeq: 158, sizeBytes: 1555469 };
  assert.equal(exactWindowBytes(stable, stable, 159, 1555470), 1555311);
  for (const change of [
    { maxSeq: 157 },
    { eventCount: 160 },
    { sizeBytes: 1555470 },
    { lastMutationAtMs: 2 },
  ])
    assert.equal(exactWindowBytes(stable, { ...stable, ...change }, 159, 1555470), undefined);
  for (const change of [
    { liveModelSwitchPending: true },
    { agentRuntimeOverride: "other" },
    { modelProvider: " " },
    { model: 8 },
  ])
    assert.equal(pressure({ ...sensor(310000), ...change }, opts).ratio, undefined);
});

test("T11/17 prefix revalidation, duplicate suppression, source filters and bounded unicode", async (t) => {
  const { fire, state, all } = await fixture(t);
  state.rows = [
    ...Array.from({ length: 130 }, (_, i) => record(i + 1, "assistant", "先前進度 " + i)),
    record(131, "user", prompt, { provenance: { kind: "external_user" } }),
    record(132, "assistant", "🧪".repeat(700) + " api_key=" + fake),
    record(133, "user", "FORWARDED", { display: false }),
    record(134, "user", "TOOL_NOISE", {
      provenance: { kind: "external_user", originSessionId: "other" },
    }),
    record(135, "user", "B9", { provenance: { kind: "internal_system" } }),
    record(136, "assistant", "api_key=" + fake),
    record(137, "user", "B9", { metadata: { source: "tool" } }),
  ];
  await fire("before");
  const text = await all();
  assert.ok(text.includes(prompt) && !no.test(text) && text.isWellFormed());
  const ctx = { runId: "other" };
  assert.equal(
    await fire("prompt", { continuity: { state: "invalidated", history: "included" } }, ctx),
    undefined,
  );
  assert.equal(
    await fire("prompt", { continuity: { state: "resumed", history: "withheld" } }, ctx),
    undefined,
  );
  const c = (await fire("prompt", {}, ctx))?.prependContext;
  assert.ok(c?.includes(prompt) && !no.test(c) && c.isWellFormed());
  assert.ok(c.length <= 10000);
  state.rows[130] = record(131, "user", "replaced");
  await fire("input", { sessionId: "s1", runId: "other", prompt: c }, ctx);
  await fire("end", { runId: "other", success: true }, ctx);
  assert.doesNotMatch(await all(), /"settled":true/);
  const visible = record(1, "user", prompt, { provenance: { kind: "external_user" } }),
    answer = record(2, "assistant", "ok");
  let n = 0;
  const snap = await readWindow(
    {
      readSessionTranscriptVisibleMessageDelta: async () =>
        ++n === 1 ? page([visible], "a", true) : page([visible, answer], "b"),
    },
    {},
    async (f) => f(),
  );
  assert.equal(snap.messages.length, 2);
  assert.equal(snap.bytes, undefined);
});

test("T08/12/19 no shadow paths, untrusted context or expired authorization", async (t) => {
  const { fire, state, dir, all, sdk, make } = await fixture(t);
  for (const [event, c] of [
    [{ agentId: "two" }, {}],
    [{ sessionId: "s1" }, { sessionEntry: { incognito: true } }],
    [{}, { noStore: true }],
    [{}, { sessionKey: key, channelId: "discord", threadId: "other" }],
    [{}, { turnTainted: "unknown" }],
    [
      {},
      {
        memoryAudience: {
          kind: "conversation",
          agentId: "one",
          sessionKey: key + "9",
          sessionId: "s1",
        },
      },
    ],
    [{}, { hookInvocation: { cacheOnly: true } }],
    [{}, { hookInvocation: { signal: AbortSignal.abort() } }],
    [{}, { inputProvenance: { kind: "internal_system" } }],
  ])
    await fire("before", event, c);
  assert.equal(await all(), "");
  const dest = path.join(dir, "sibling");
  await fs.mkdir(dest);
  await fs.symlink(dest, path.join(dir, "memory"));
  await fire("before");
  assert.deepEqual(await fs.readdir(dest), []);
  const slow = createHandoff({
    sdk: { ...sdk, getSessionEntryAsync: () => new Promise(() => {}) },
    workspace: () => dir,
    allowed: () => true,
    warning: (x) => state.warnings.push(x),
    deadlineMs: 40,
  });
  await fire("before", {}, {}, slow);
  assert.ok(state.warnings.includes("timeout"));
  assert.doesNotMatch(JSON.stringify(state.warnings), no);
});

test("T07/15 uncertain and delayed operations never consume a retry or replace a newer commit", async (t) => {
  const { fire, state, sdk, all, dir, make } = await fixture(t);
  const first = make();
  state.rows = [];
  await fire("early");
  assert.equal(await all(), "");
  state.rows = base();
  await fire("early");
  assert.match(await all(), /"phase":"early"/);
  const parent = path.join(dir, "memory/session_handoffs/managed-v1");
  const sub = path.join(parent, (await fs.readdir(parent))[0]);
  const index = path.join(sub, "index.json");
  const before = await fs.readFile(index, "utf8");
  const rename = fs.rename;
  let failed = false;
  try {
    fs.rename = async (a, b) => {
      if (b === index) {
        failed = true;
        throw Object.assign(Error("synthetic"), { code: "EIO" });
      }
      return rename(a, b);
    };
    await fire("before");
  } finally {
    fs.rename = rename;
  }
  assert.ok(failed);
  assert.equal(await fs.readFile(index, "utf8"), before);
  assert.equal((await fs.readdir(sub)).filter((n) => n.endsWith(".md")).length, 1);
  let start, release;
  const started = new Promise((r) => (start = r)),
    gate = new Promise((r) => (release = r));
  const orig = sdk.readSessionTranscriptVisibleMessageDelta;
  let delay = true;
  sdk.readSessionTranscriptVisibleMessageDelta = async (q) => {
    if (delay) {
      delay = false;
      start();
      await gate;
    }
    return orig(q);
  };
  const late = fire("before", {}, { runId: "old" }, first);
  await started;
  await fire("after", { compactedCount: 2 }, { runId: "new" });
  const newer = await fs.readFile(index, "utf8");
  release();
  await late;
  assert.equal(JSON.parse(newer).phase, "after");
  assert.equal((await fs.readFile(index, "utf8")) === newer, true);
  await fire("after", { compactedCount: 0 });
  assert.equal((await fs.readFile(index, "utf8")) === newer, true);
  state.epoch = "new";
  state.rows = [record(1, "user", "new window", { provenance: { kind: "external_user" } })];
  await fire("early");
  const active = JSON.parse(await fs.readFile(index, "utf8"));
  assert.equal(active.phase, "early");
  assert.ok(
    (await fs.readFile(path.join(sub, active.generation + ".md"), "utf8")).includes("new window"),
  );
});

test("T12/16 old input, failed end, empty evidence and a modified archive are not confirmation", async (t) => {
  const { fire, state, dir, all } = await fixture(t);
  await fire("before");
  const phase = async () => {
    const root = path.join(dir, "memory/session_handoffs/managed-v1");
    const sub = path.join(root, (await fs.readdir(root))[0]);
    return { sub, m: JSON.parse(await fs.readFile(path.join(sub, "index.json"), "utf8")) };
  };
  const first = { runId: "one" };
  const text = (await fire("prompt", {}, first)).prependContext;
  await fire("input", { prompt: text, runId: "one", sessionId: "s1" }, first);
  await fire("end", { success: false, runId: "one" }, first);
  assert.equal((await phase()).m.settled, false);
  state.epoch = "changed";
  state.rows = [record(1, "user", "A7 replacement")];
  await fire("after", { compactedCount: 2 }, { runId: "new" });
  const next = { runId: "two" };
  const second = (await fire("prompt", {}, next)).prependContext;
  assert.notEqual(text, second);
  await fire("input", { sessionId: "s1", runId: "one", prompt: text }, first);
  await fire("end", { runId: "one", success: true }, first);
  await fire("input", { sessionId: "s1", runId: "two", prompt: text }, next);
  await fire("end", { runId: "two", success: true }, next);
  const { m, sub } = await phase();
  assert.ok(!m.settled && !m.attempts.at(-1).confirmed);
  const archive = path.join(sub, m.generation + ".md");
  await fs.appendFile(archive, " tampered");
  const original = await all();
  assert.equal(await fire("prompt", {}, { runId: "third" }), undefined);
  assert.equal((await all()) === original, true);
});

test("T08/11/19 store loss, archive errors, cold reads, bounds and tampered manifest fail closed", async (t) => {
  const { fire, state, dir, all } = await fixture(t);
  await fire("before");
  const prior = await all();
  for (const code of [
    "SQLITE_BUSY",
    "EACCES",
    "UNKNOWN_SCHEMA",
    "COLD_ARCHIVE",
    "ERR_SESSION_RETIRED",
  ]) {
    state.read = () => {
      throw Object.assign(Error("retired-secret"), { code });
    };
    await fire("before");
    assert.equal(await fire("prompt", {}, { runId: "trial" }), undefined);
    assert.equal((await all()) === prior, true);
  }
  delete state.read;
  state.e.archivedAt = Date.now();
  await fire("before");
  assert.equal(await fire("prompt", {}, { runId: "trial" }), undefined);
  delete state.e.archivedAt;
  const stored = state.e;
  state.e = undefined;
  await fire("before");
  assert.equal((await all()) === prior, true);
  state.e = stored;
  const root = path.join(dir, "memory/session_handoffs/managed-v1");
  const sub = path.join(root, (await fs.readdir(root))[0]);
  const f = path.join(sub, "index.json");
  const m = JSON.parse(await fs.readFile(f, "utf8"));
  m.schema = 999;
  await fs.writeFile(f, JSON.stringify(m));
  await fire("after", { compactedCount: 2 });
  assert.equal(await fire("prompt", {}, { runId: "trial" }), undefined);
  assert.equal(JSON.parse(await fs.readFile(f, "utf8")).schema, 999);
  assert.doesNotMatch(JSON.stringify(state.warnings), no);
});

test("T11/16 no truncated drain, non-user consumption or duplicate generation after repeated notifications", async (t) => {
  const { fire, state, all } = await fixture(t);
  let count = 0;
  await assert.rejects(
    readWindow(
      {
        readSessionTranscriptVisibleMessageDelta: async () =>
          ++count === 1 ? page(base(), "next", true) : page([], "next", false),
      },
      {},
      async (fn) => fn(),
    ),
    /cursor-stalled/,
  );
  await fire("after", { compactedCount: 1 });
  const orig = await all();
  assert.match(orig, /A7/);
  await fire("after", { compactedCount: 1 }, { runId: "later-observation" });
  assert.equal((await all()) === orig, true);
  for (const trigger of ["memory", "cron", "heartbeat", "event"])
    assert.equal(await fire("prompt", {}, { runId: "runner", trigger }), undefined);
  assert.equal((await all()) === orig, true);
  const id = { runId: "real-turn", trigger: "user" };
  const text = (await fire("prompt", {}, id))?.prependContext;
  assert.ok(text?.includes("A7"));
  await fire("input", { prompt: text + text, sessionId: "s1", runId: id.runId }, id);
  await fire("end", { runId: id.runId, success: true }, id);
  assert.doesNotMatch(await all(), /"settled":true/);
  state.clock += 86400000;
  assert.equal(await fire("prompt", {}, { runId: "expired" }), undefined);
});

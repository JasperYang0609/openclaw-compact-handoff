// Protocol probes with synthetic local input and non-delivering host doubles.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHandoff } from "../plugin/src/managed.mjs";

async function setup(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "bridge-contract-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const user = "A7 only: leave the preview private.";
  const id = {
    agentId: "demo",
    sessionKey: "agent:demo:channel:sandbox",
    sessionId: "synthetic-one",
  };
  const entry = {
    sessionId: id.sessionId,
    lifecycleRevision: "rev1",
    totalTokensFresh: true,
    totalTokensVersion: 2,
    totalTokens: 700,
    contextTokens: 1000,
    contextTokensSource: "runtime",
    model: "m",
    modelProvider: "example",
    agentHarnessId: "example",
  };
  const row = {
    entryId: "one",
    seq: 1,
    parentId: null,
    role: "user",
    message: { role: "user", content: user, provenance: { kind: "external_user" } },
  };
  const st = {
    time: 1_900_000_000_000,
    rev: "a",
    grant: true,
    notices: [],
    events: [],
    queue: [],
    entry,
  };
  const callbacks = {
    agent: {
      events: {
        emitAgentEvent(v) {
          st.events.push(v);
          return { emitted: true };
        },
      },
    },
    session: {
      workflow: {
        async enqueueNextTurnInjection(v) {
          st.queue.push(v);
          if (st.fail === "throw") throw Error(user);
          return { enqueued: !st.fail, sessionKey: v.sessionKey, id: "unique" };
        },
      },
    },
  };
  const host = {
    sdk: {
      getSessionEntryAsync: async () => entry,
      getSessionEntryByIdAsync: async () => ({ sessionKey: id.sessionKey, entry }),
      readTranscriptStatsAsync: async () => ({ eventCount: 1, maxSeq: 0, sizeBytes: 200 }),
      readSessionTranscriptVisibleMessageDelta: async ({ cursor }) => ({
        kind: "page",
        cursor: st.rev,
        entries: cursor ? [] : [row],
        hasMore: false,
        serializedBytes: cursor ? 0 : 201,
      }),
    },
    workspace: () => dir,
    warning: (code) => st.notices.push(code),
    now: () => st.time,
    allowed: () => st.grant,
    hookApi: callbacks,
  };
  const fire = (kind, runId, ev = {}, ctx = {}) =>
    createHandoff(host)(kind, ev, { ...id, workspaceDir: dir, runId, trigger: "user", ...ctx });
  const prompt = async (r, e = {}) => (await fire("prompt", r, e))?.prependContext;
  const find = async () => {
    const root = path.join(dir, "memory/session_handoffs/managed-v1");
    const list = await fs.readdir(root);
    assert.equal(list.length, 1);
    return path.join(root, list[0], "index.json");
  };
  const state = async () => JSON.parse(await fs.readFile(await find(), "utf8"));
  return { st, callbacks, id, user, dir, fire, prompt, state, find };
}

test("deferred system input can confirm a successful end only for the same complete run", async (t) => {
  const { fire, prompt, state, id, user } = await setup(t);
  await fire("before", "capture");
  const text = await prompt("a");
  assert.ok(text.includes(user));
  await fire("end", "a", { success: true });
  for (const ev of [
    { runId: "a", systemPrompt: text.slice(1) },
    { runId: "a", systemPrompt: text, prompt: text },
    { runId: "b", systemPrompt: text },
    { runId: "a", sessionId: id.sessionId + "x", systemPrompt: text },
  ]) {
    await fire("input", "a", ev);
    assert.equal((await state()).settled, false);
  }
  await fire("input", "a", { runId: "a", systemPrompt: "pre\n" + text + "\npost" });
  assert.equal((await state()).settled, true);
  assert.equal(await prompt("b"), undefined);
});

test("in-flight grace and an actual same-run rebuild do not spend the retry", async (t) => {
  const { fire, prompt, state, st } = await setup(t);
  await fire("before", "save");
  const p = await prompt("one", { messages: [], prompt: "question" });
  assert.ok(p);
  assert.equal(await prompt("one", { messages: [], prompt: "rebuilt" }), p);
  assert.equal(await prompt("one", { messages: [], prompt: p }), undefined);
  st.time += 119999;
  assert.equal(await prompt("two"), undefined);
  assert.equal((await state()).attempts.length, 1);
  st.time++;
  assert.ok(await prompt("two"));
  assert.equal((await state()).attempts.length, 2);
  assert.equal(await prompt("three"), undefined);
  st.time += 120000;
  assert.equal(await prompt("four"), undefined);
  assert.equal((await state()).notice.reason, "agent-end-missing");
  assert.equal(st.events.length, 1);
});

test("a fresh high-pressure prompt can capture once when preprocessed was absent; withheld history cannot", async (t) => {
  const { fire, prompt, state, st, user, dir } = await setup(t);
  const e = { prompt: "preview", messages: [] };
  await prompt("no", { ...e, continuity: { state: "invalidated", history: "withheld" } });
  await fire("prompt", "no", e, { trigger: "cron" });
  await assert.rejects(fs.stat(path.join(dir, "memory")), { code: "ENOENT" });
  const p = await prompt("a", e);
  assert.ok(p?.includes(user));
  assert.equal((await state()).phase, "early");
  await fire("input", "a", { runId: "a", prompt: p });
  await fire("end", "a", { success: true });
  assert.equal((await state()).settled, true);
  assert.equal(await prompt("b", e), undefined);
  st.entry.totalTokensFresh = false;
  st.time += 1_300_000;
  assert.equal(await prompt("c", e), undefined);
});

for (const failure of ["throw", "unconfirmed", "absent"])
  test(`two failed ends, one event, content-free idempotent recovery: ${failure}`, async (t) => {
    const { fire, st, state, callbacks, id, user, prompt } = await setup(t);
    await fire("after", "save", { compactedCount: 1 });
    const workflow = callbacks.session.workflow;
    st.fail = failure;
    if (failure === "absent") delete callbacks.session.workflow;
    for (const r of ["a", "b"]) {
      assert.ok(await prompt(r));
      await fire("end", r, { success: false });
      await fire("end", r, { success: false });
    }
    const first = await state();
    assert.equal(first.warned, true);
    assert.equal(st.events.length, 1);
    assert.equal(first.notice.eventBusStatus, "accepted");
    assert.equal(first.notice.reason, "agent-end-failed");
    assert.equal(
      first.notice.nextTurnInjectionStatus,
      { throw: "failed", unconfirmed: "host-unconfirmed", absent: "unavailable" }[failure],
    );
    const previous = st.queue.length;
    assert.equal(await prompt("b"), undefined);
    assert.equal(st.queue.length, previous);
    callbacks.session.workflow = workflow;
    st.fail = false;
    assert.equal(await prompt("later"), undefined);
    assert.equal(st.queue.length, previous + 1);
    assert.equal(st.events.length, 1);
    assert.equal((await state()).notice.nextTurnInjectionStatus, "enqueued");
    const key = st.queue[0].idempotencyKey;
    assert.match(key, /^compact-handoff-warning:[a-f0-9]{32}$/);
    for (const q of st.queue) {
      assert.equal(q.sessionKey, id.sessionKey);
      assert.equal(q.idempotencyKey, key);
      assert.equal(q.placement, "prepend_context");
      assert.ok(q.ttlMs > 0 && q.ttlMs <= 86400000);
    }
    for (const x of [
      st.events[0].data,
      ...st.queue.map(({ text, metadata }) => ({ text, metadata })),
      st.notices,
      first.notice,
    ])
      for (const denied of [id.sessionKey, id.sessionId, user, "<compact-handoff generation="])
        assert.ok(!JSON.stringify(x).includes(denied));
    assert.equal(st.events[0].stream, "compact-handoff.lifecycle");
    assert.equal(st.events[0].data.type, "compact_handoff_terminal_unconfirmed");
    for (const [pluginId, idempotencyKey] of [
      ["elsewhere", key],
      ["compact-handoff", key + "x"],
    ])
      await fire("prepare", "next", { queuedInjections: [{ pluginId, idempotencyKey }] });
    assert.equal((await state()).notice.nextTurnInjectionStatus, "enqueued");
    await fire("prepare", "next", {
      queuedInjections: [{ pluginId: "compact-handoff", idempotencyKey: key }],
    });
    assert.equal((await state()).notice.nextTurnInjectionStatus, "drained-for-turn");
    assert.equal(await prompt("last"), undefined);
    assert.equal(st.queue.length, previous + 1);
    assert.equal(st.events.length, 1);
    assert.equal((await state()).settled, false);
  });

test("second success may receive a late input; a new run without it creates only a missing-ack notice", async (t) => {
  const { fire, prompt, st, state } = await setup(t);
  await fire("before", "save");
  for (const r of ["one", "two"]) {
    assert.ok(await prompt(r));
    await fire("end", r, { success: true });
  }
  assert.equal(st.events.length, 0);
  assert.equal(await prompt("three"), undefined);
  assert.equal((await state()).notice.reason, "prompt-ack-missing");
  assert.equal(st.events.length, 1);
  assert.equal(st.queue.length, 1);
});

test("pending event is never replayed; queue retry requires fresh identity, permission and epoch", async (t) => {
  const { fire, prompt, st, state, find } = await setup(t);
  await fire("before", "save");
  st.fail = true;
  for (const r of ["a", "b"]) {
    await prompt(r);
    await fire("end", r, { success: false });
  }
  const m = await state();
  m.notice.eventBusStatus = "pending";
  m.notice.nextTurnInjectionStatus = "pending";
  await fs.writeFile(await find(), JSON.stringify(m));
  st.grant = false;
  await prompt("later");
  st.grant = true;
  st.rev = "changed";
  await prompt("later");
  assert.equal(st.queue.length, 1);
  st.rev = "a";
  st.fail = false;
  await prompt("later");
  assert.equal(st.queue.length, 2);
  assert.equal(st.events.length, 1);
  assert.equal((await state()).notice.eventBusStatus, "pending");
});

test("bootstrap uses only an independently registered, scope-bound project pointer and no transcript", async (t) => {
  const { id, fire, dir, user } = await setup(t);
  await fire("before", "save");
  const base = path.join(dir, "memory/project_states"),
    reg = path.join(base, "registry.json"),
    project = "demo-project",
    folder = path.join(base, project);
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const write = (p, v) => fs.writeFile(p, JSON.stringify(v), { mode: 0o600 });
  const mapping = { schema_version: 1, sessions: { [id.sessionKey]: { project } } };
  await write(reg, mapping);
  await write(path.join(folder, "ACTIVE_TASK_STATE.json"), {
    schema_version: 1,
    project,
    active_task_id: "case-7",
    next_step: "preview",
    resume_instruction: "api_key=FAKE_BANNED_VALUE_83",
  });
  await write(path.join(folder, "PROJECT_GATES.json"), {
    schema_version: 1,
    project,
    forbidden_actions: ["publish"],
  });
  const bootstrapFiles = [];
  for (let i = 0; i < 2; i++) await fire("bootstrap", "run", {}, { bootstrapFiles });
  assert.equal(bootstrapFiles.length, 1);
  const p = bootstrapFiles[0];
  assert.equal(p.name, "PROJECT_RECOVERY.md");
  assert.ok(p.content.includes("case-7") && !p.content.includes(user) && p.content.length <= 1500);
  assert.doesNotMatch(p.content, /FAKE_BANNED_VALUE/);
  const rejected = [];
  await fire("bootstrap", "run", {}, { bootstrapFiles: rejected, sessionId: "unknown" });
  await write(reg, { sessions: { [id.sessionKey]: { project: "../demo-project" } } });
  await fire("bootstrap", "run", {}, { bootstrapFiles: rejected });
  await write(reg, mapping);
  await fs.rename(folder, folder + "-real");
  await fs.symlink(folder + "-real", folder);
  await fire("bootstrap", "run", {}, { bootstrapFiles: rejected });
  assert.deepEqual(rejected, []);
});

test("official private key forms deny before even querying an entry", async (t) => {
  const { dir } = await setup(t);
  let reads = 0;
  const probe = createHandoff({
    allowed: () => true,
    workspace: () => dir,
    warning: () => {},
    sdk: {
      getSessionEntryAsync: async () => {
        reads++;
      },
    },
  });
  for (const kind of ["dashboard", "subagent", "internal-session-effects"])
    await probe(
      "before",
      {},
      {
        agentId: "demo",
        sessionId: "example",
        sessionKey: `agent:demo:${kind}:incognito-random`,
        workspaceDir: dir,
      },
    );
  assert.equal(reads, 0);
});

test("an event failure never logs host data or prevents queue recovery; route attempts are bounded", async (t) => {
  const { fire, st, prompt, state, callbacks } = await setup(t);
  await fire("before", "save");
  st.fail = "throw";
  let count = 0;
  callbacks.agent.events.emitAgentEvent = () => {
    count++;
    throw Error("PRIVATE_LOG_DETAIL");
  };
  for (const id of ["first", "again"]) {
    const body = await prompt(id);
    await fire("input", id, { runId: id, prompt: body });
    await fire("end", id, { success: false });
  }
  for (let i = 0; i < 10; i++) assert.equal(await prompt("retry-" + i), undefined);
  assert.equal(count, 1);
  assert.equal(st.queue.length, 4);
  assert.equal((await state()).notice.eventBusStatus, "failed");
  assert.doesNotMatch(JSON.stringify([await state(), st.notices]), /PRIVATE_LOG_DETAIL/);
});

test("second success followed by the exact late input settles without any warning", async (t) => {
  const { fire, prompt, state, st } = await setup(t);
  await fire("before", "save");
  await prompt("r");
  await fire("end", "r", { success: false });
  const content = await prompt("s");
  await fire("end", "s", { success: true });
  await fire("input", "s", { runId: "s", prompt: content });
  assert.ok((await state()).settled);
  assert.equal(await prompt("z"), undefined);
  assert.equal(st.queue.length + st.events.length, 0);
});

test("old warning cannot claim the latest generation after a rewrite", async (t) => {
  const { fire, state, prompt, st } = await setup(t);
  for (const tag of ["old", "new"]) {
    st.rev = tag;
    await fire("before", "capture-" + tag);
    for (const id of [tag + "-1", tag + "-2"]) {
      assert.ok(await prompt(id));
      await fire("end", id, { success: false });
    }
  }
  assert.equal(st.events.length, 2);
  assert.equal(st.queue.length, 2);
  const [old, current] = st.queue.map((q) => q.idempotencyKey);
  assert.notEqual(old, current);
  const drain = (key, run) =>
    fire("prepare", run, {
      queuedInjections: [{ pluginId: "compact-handoff", idempotencyKey: key }],
    });
  await drain(old, "stale");
  assert.equal((await state()).notice.nextTurnInjectionStatus, "enqueued");
  await drain(current, "current");
  assert.equal((await state()).notice.nextTurnInjectionStatus, "drained-for-turn");
  assert.equal(await prompt("later"), undefined);
  assert.equal(st.events.length, 2);
  assert.equal(st.queue.length, 2);
});

test("expiry does not renew retry time or issue another event after an unfinished run", async (t) => {
  const { fire, state, prompt, st } = await setup(t);
  st.fail = true;
  await fire("before", "capture");
  const start = st.time;
  for (const r of ["a", "b"]) {
    assert.ok(await prompt(r));
    st.time += 120000;
  }
  assert.equal(await prompt("missing"), undefined);
  assert.equal((await state()).notice.reason, "agent-end-missing");
  assert.equal(st.queue.length, 1);
  assert.equal(st.queue[0].ttlMs, 86400000 - 240000);
  st.time = start + 86400000 - 1;
  assert.equal(await prompt("p1"), undefined);
  assert.equal(st.queue.length, 2);
  assert.equal(st.queue[1].ttlMs, 1);
  st.time++;
  assert.equal(await prompt("p2"), undefined);
  assert.equal(st.queue.length, 2);
  assert.equal(st.events.length, 1);
});

test("no-store surfaces forbid both capture and recovery even after a previously valid save", async (t) => {
  const { fire, st, dir, state } = await setup(t);
  const denied = async () => {
    for (const kind of ["early", "before", "prompt"]) {
      for (const [ev, ctx] of [
        [{ noStore: true }, {}],
        [{}, { noStore: true }],
        [{}, { sessionEntry: { noStore: true } }],
        [{}, { sessionEntry: { ephemeral: true } }],
      ])
        assert.equal(await fire(kind, "denied", ev, ctx), undefined);
      st.entry.noStore = true;
      assert.equal(await fire(kind, "denied"), undefined);
      delete st.entry.noStore;
    }
  };
  await denied();
  await assert.rejects(fs.stat(path.join(dir, "memory")), { code: "ENOENT" });
  await fire("before", "save");
  const original = await state();
  await denied();
  assert.deepEqual(await state(), original);
  assert.equal(st.queue.length + st.events.length, 0);
});

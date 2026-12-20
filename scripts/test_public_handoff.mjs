import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicAccess, pendingCapture, supported } from "../plugin/src/public.mjs";
import { readWindow } from "../plugin/src/snapshot.mjs";
const id = "compact-handoff",
  version = "2026.12.15";
const key = "agent:one:discord:channel:111",
  ctx = { sessionKey: key, sessionId: "s", agentId: "one", runId: "original", turnTainted: false };
function owner() {
  const entry = { enabled: true },
    ctrl = new AbortController();
  const config = { plugins: { entries: { [id]: entry } } };
  const api = {
    id,
    config,
    registrationMode: "full",
    lifecycle: { signal: ctrl.signal },
    runtime: { version },
  };
  return { api, config, entry, ctrl };
}
test("public package protects unsupported versions and has one managed entry", async () => {
  const data = JSON.parse(await readFile(new URL("../plugin/package.json", import.meta.url)));
  assert.equal(data.openclaw.install.minHostVersion, ">=2026.12.15");
  assert.deepEqual(data.openclaw.extensions, ["./dist/index.js"]);
  assert.equal(data.openclaw.hooks, undefined);
  assert.ok(supported(version));
  for (const v of [
    null,
    undefined,
    20261215,
    "2026.12.14",
    "2026.12.16",
    "2026.12.15-dev",
    "2026.12.15other",
    "2026.12.15 ",
  ])
    assert.equal(supported(v), false);
});
test("install consent scoped to host-gated calls; never delegated to compaction/internal callbacks", () => {
  const { api, config, entry, ctrl } = owner();
  const check = (kind) => publicAccess(api, config, kind);
  for (const k of ["early", "bootstrap", "before", "after", "anything"])
    assert.equal(check(k), false);
  for (const k of ["prompt", "prepare", "input", "end"]) assert.equal(check(k), true);
  entry.hooks = { allowConversationAccess: false };
  assert.equal(check("prompt"), false);
  entry.hooks.allowConversationAccess = "true";
  assert.equal(check("prompt"), false);
  entry.hooks.allowConversationAccess = true;
  assert.equal(check("before"), true);
  entry.hooks.allowPromptModification = false;
  assert.equal(check("before"), false);
  delete entry.hooks;
  config.plugins.deny = [id];
  assert.equal(check("prompt"), false);
  delete config.plugins.deny;
  config.plugins.allow = ["other"];
  assert.equal(check("prompt"), false);
  delete config.plugins.allow;
  entry.enabled = false;
  assert.equal(check("prompt"), false);
  entry.enabled = true;
  ctrl.abort();
  assert.equal(check("prompt"), false);
});
test("public callback fails closed for missing owner, retired or replaced grants and legacy hook conflict", () => {
  for (const variant of [
    "no-id",
    "no-signal",
    "wrong-owner",
    "registration",
    "explicit-removed",
    "overlap",
    "old-veto",
  ]) {
    const { api, config, entry } = owner();
    const effective = structuredClone(config);
    if (variant === "no-id") delete api.id;
    if (variant === "no-signal") delete api.lifecycle;
    if (variant === "wrong-owner") api.id = "other";
    if (variant === "registration") api.registrationMode = "setup-only";
    if (variant === "explicit-removed") entry.hooks = { allowConversationAccess: true };
    if (variant === "old-veto") entry.hooks = { allowConversationAccess: false };
    if (variant === "overlap")
      effective.hooks = { internal: { enabled: true, entries: { [id]: { enabled: true } } } };
    assert.equal(publicAccess(api, effective, "prompt"), false, variant);
  }
});
test("unprivileged after notification retains no body, no early read, no cross-id/route signal or replay", () => {
  let time = 1;
  const pending = pendingCapture(() => time);
  const note = (ev = {}, cx = {}) =>
    pending.note({ compactedCount: 2, summary: "not-a-summary", ...ev }, { ...ctx, ...cx });
  const next = { ...ctx, runId: "next" };
  for (const [e, c] of [
    [{ compactedCount: 0 }, {}],
    [{ previousSessionId: "old" }, {}],
    [{ noStore: true }, {}],
    [{ sessionId: "x" }, {}],
    [{}, { turnTainted: "unknown" }],
    [{}, { incognito: true }],
    [{}, { sessionId: undefined }],
    [{}, { readOnly: true }],
    [{}, { inputProvenance: { kind: "inter_session" } }],
    [{}, { trigger: "cron" }],
  ]) {
    note(e, c);
    assert.equal(pending.take(next), false);
  }
  note();
  for (const c of [
    { sessionId: "new" },
    { agentId: "two" },
    { sessionKey: key + "x" },
    { accountId: "different" },
    { threadId: 7 },
    { runId: "original" },
  ])
    assert.equal(pending.take({ ...next, ...c }), false);
  assert.equal(pending.take(next), true);
  assert.equal(pending.take(next), false);
  note();
  time += 86400001;
  assert.equal(pending.take(next), false);
  note();
  time--;
  assert.equal(pending.take(next), false);
});
const direct = async (fn) => fn();
async function scan(total, opts = {}) {
  const entries = Array.from({ length: 7 }, (_, i) => ({
    entryId: "x" + i,
    seq: i + 11,
    role: "user",
    message: { role: "user", content: "m".repeat(i === 6 ? total - 6 * 220000 : 220000) },
  }));
  const stats = { eventCount: 18, maxSeq: 17, sizeBytes: total + 550000 };
  let sample = 0;
  return readWindow(
    {
      readTranscriptStatsAsync: async () => ({
        ...stats,
        maxSeq: opts.moving ? stats.maxSeq + ++sample : opts.stale ? 11 : stats.maxSeq,
      }),
      readSessionTranscriptVisibleMessageDelta: async ({ cursor }) => {
        const i = Number(cursor ?? 0),
          row = entries[i];
        return {
          kind: "page",
          entries: [row],
          serializedBytes: opts.under ? 300 : row.message.content.length + 200,
          cursor: String(i + 1),
          hasMore: i < 6,
        };
      },
    },
    {},
    direct,
    undefined,
    true,
  );
}
test("T09 reset-window: threshold proof is not an exact size; never trust history or one page alone", async () => {
  for (const n of [1499999, 1500000, 1500001]) {
    const snap = await scan(n);
    assert.equal(snap.bytes, undefined);
    assert.equal(snap.provenLarge, n >= 1500000);
  }
  for (const opts of [{ moving: true }, { under: true }, { stale: true }])
    assert.equal((await scan(1500000, opts)).provenLarge, false);
});
test("prompt accounting: require an observed increase within one current binding, never replay a late count", () => {
  let t = 50;
  const pending = pendingCapture(() => t);
  const take = (runId, count, binding = "one", extra = {}) =>
    pending.take({ ...ctx, runId, ...extra }, binding, count);
  assert.equal(take("a", 7), false);
  assert.equal(take("b", 7), false);
  assert.equal(take("c", 8), true);
  assert.equal(take("d", 8), false);
  assert.equal(take("d", 9), false);
  assert.equal(take("e", 9), false);
  assert.equal(take("f", 2), false);
  assert.equal(take("g", 3, "two"), false);
  assert.equal(take("h", 4, "two", { sessionId: "else" }), false);
  assert.equal(take("i", 4, "two", { turnTainted: "unknown" }), false);
  t += 86400000;
  assert.equal(take("j", 5, "two"), false);
  t--;
  assert.equal(take("k", 6, "two"), false);
  assert.equal(take("l", -1, "two"), false);
  assert.equal(take("m", 7, "two"), false);
  pending.note({ compactedCount: 1 }, { ...ctx, runId: "n" });
  assert.equal(take("o", 7, "two"), true);
  assert.equal(take("p", 8, "two"), false);
  assert.equal(take("q", 9, "two"), true);
  assert.equal(take("r", undefined, "zero"), false);
  assert.equal(take("s", 1, "zero"), true);
});

test("rebuild matches all five reviewed files of the Git install target", async () => {
  const file = (name) => readFile(new URL("../plugin/" + name, import.meta.url));
  const pin = JSON.parse(await file("preview.json"));
  assert.equal(pin.version, JSON.parse(await file("package.json")).version);
  assert.match(pin.commit, /^[0-9a-f]{40}$/);
  assert.match(pin.tree, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(pin.sha256).sort(), [
    "LICENSE",
    "README.md",
    "dist/index.js",
    "openclaw.plugin.json",
    "package.json",
  ]);
  for (const [name, expected] of Object.entries(pin.sha256)) {
    assert.equal(
      createHash("sha256")
        .update(await file(name))
        .digest("hex"),
      expected,
      name,
    );
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHandoff } from "../plugin/src/managed.mjs";
import { pendingCapture } from "../plugin/src/public.mjs";

// Only a gated prompt can act on the hint. Neither the interrupted page nor
// a notification is a summary, a grant, or a completed save.
async function scenario(t, change = "ok") {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "ch-interrupt-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entry = { sessionId: "a", lifecycleRevision: 5, compactionCount: 3 };
  const ctx = {
    agentId: "one",
    sessionKey: "agent:one:discord:channel:123",
    sessionId: "a",
    workspaceDir: root,
    runId: "signal",
    turnTainted: false,
    senderId: "sender-a",
    chatId: "chat-a",
  };
  if (change === "unidentified") delete ctx.senderId;
  if (change === "channel-sender") ctx.channelContext = { sender: { id: "channel-a" } };
  let clock = 2e12,
    access = true,
    paused = true,
    epoch = "first",
    reads = 0,
    starts = 0;
  const pending = pendingCapture(() => clock);
  const sdk = {
    getSessionEntryAsync: async () => ({ ...entry }),
    getSessionEntryByIdAsync: async () => ({ entry: { ...entry }, sessionKey: ctx.sessionKey }),
    readTranscriptStatsAsync: async () => ({ sizeBytes: 500 }),
    async readSessionTranscriptVisibleMessageDelta({ cursor, start }) {
      assert.equal(start, "reset-window");
      reads++;
      if (!cursor) starts++;
      if (!cursor && starts === 2 && change === "concurrent") {
        await handle(
          "prompt",
          { prompt: "other", messages: [] },
          { ...ctx, senderId: "sender-b", runId: "superseding", turnTainted: true },
        );
      }
      const i = cursor ? Number(cursor.split(":")[1]) : 0;
      if (paused && i === (change === "no-anchor" ? 0 : 1))
        return {
          kind: "unavailable",
          reason: change === "other" ? "other" : "projection_rebuilding",
        };
      const content =
        i === 0
          ? ["rewrite", "duplicate", "eviction"].includes(change) && !paused
            ? "changed"
            : "A7 使用藍色"
          : "下一步：核對兩個欄位";
      const message = { role: "user", content, provenance: { kind: "external_user" } };
      return {
        kind: "page",
        cursor: `${epoch}:${Math.min(i + 1, 2)}`,
        hasMore: i === 0,
        entries: i >= 2 ? [] : [{ entryId: `m${i}`, seq: i + 1, role: "user", message }],
        serializedBytes: i >= 2 ? 0 : 250,
      };
    },
  };
  const warnings = [];
  const handle = createHandoff({
    sdk,
    workspace: () => root,
    allowed: () => access,
    beginPrompt: pending.beginPrompt,
    takePending: pending.take,
    now: () => clock,
    warning: (code) => warnings.push(code),
  });
  const turn = (runId) => handle("prompt", { prompt: "question", messages: [] }, { ...ctx, runId });
  if (change === "counter") {
    await turn("base");
    entry.compactionCount++;
  } else pending.note({ compactedCount: 1 }, ctx);
  assert.equal(await turn("interrupted"), undefined);
  assert.ok(warnings.includes("projection-unavailable"));
  assert.equal((await fs.readdir(root)).length, 0);
  assert.equal(starts, 1);
  paused = change === "twice";
  if (change === "reset") epoch = "other";
  if (change === "sender") ctx.senderId = "sender-b";
  if (change === "chat") ctx.chatId = "chat-b";
  if (change === "sender-missing") delete ctx.senderId;
  if (change === "channel-sender") ctx.channelContext.sender.id = "channel-b";
  if (change === "expired") clock += 86_400_000;
  if (change === "rollback") clock--;
  if (change === "count") entry.compactionCount--;
  if (change === "revoked") access = false;
  if (change === "rebound") entry.lifecycleRevision++;
  if (change === "eviction") {
    for (let i = 0; i < 128; i++)
      pending.note(
        { compactedCount: 1 },
        { ...ctx, runId: `other-${i}`, sessionKey: `agent:one:discord:channel:${i + 500}` },
      );
  }
  if (change === "duplicate" || change === "eviction") pending.note({ compactedCount: 1 }, ctx);
  if (change === "duplicate-ttl") {
    clock += 86_399_999;
    pending.note({ compactedCount: 1 }, ctx);
    clock++;
  }
  const out = await turn(
    change === "same-run" ? "interrupted" : change === "origin" ? "signal" : "second",
  );
  const readsAtSecond = reads;
  access = true;
  paused = false;
  entry.lifecycleRevision = 5;
  epoch = "first";
  ctx.senderId = "sender-a";
  ctx.chatId = "chat-a";
  if (["ok", "counter"].includes(change)) {
    const text = out?.prependContext;
    assert.ok(
      text?.includes("A7 使用藍色") && text.includes("核對兩個欄位"),
      "one current envelope",
    );
    assert.equal(await turn("second"), undefined);
    const next = { ...ctx, runId: "second" };
    await handle("input", { runId: "second", sessionId: "a", prompt: text }, next);
    await handle("end", { runId: "second", success: true }, next);
    const files = await fs.readdir(root, { recursive: true });
    const index = JSON.parse(
      await fs.readFile(
        path.join(
          root,
          files.find((f) => f.endsWith("index.json")),
        ),
        "utf8",
      ),
    );
    assert.ok(index.settled && index.observedAtPrompt && index.attempts.length === 1);
    assert.equal(index.summaryAudit, "summary-unavailable");
    assert.ok(!JSON.stringify(index).includes("first:"));
  } else {
    assert.equal(out, undefined, change);
    assert.equal(await turn("third"), undefined, change);
    assert.equal(reads, readsAtSecond, change);
    assert.equal((await fs.readdir(root)).length, 0, change);
    assert.equal(
      starts,
      ["reset", "rewrite", "twice", "concurrent", "duplicate", "eviction"].includes(change) ? 2 : 1,
      change,
    );
  }
}
test("T11/13 deferred visible text resumes once from verified prefix, never a native audit", async (t) => {
  for (const change of ["ok", "counter"]) await scenario(t, change);
});
test("T11/13 no partial state or replay after a second failure, veto, reset, rewrite or stale binding", async (t) => {
  for (const change of [
    "no-anchor",
    "other",
    "revoked",
    "rebound",
    "expired",
    "rollback",
    "same-run",
    "count",
    "twice",
    "reset",
    "rewrite",
  ])
    await scenario(t, change);
});

for (const variant of [
  "sender",
  "chat",
  "sender-missing",
  "unidentified",
  "channel-sender",
  "concurrent",
  "origin",
  "duplicate",
  "eviction",
  "duplicate-ttl",
]) {
  test(`T08/13 interrupted scan is invalidated: ${variant}`, async (t) => scenario(t, variant));
}

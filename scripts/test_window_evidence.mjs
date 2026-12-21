import test from "node:test";
import assert from "node:assert/strict";
import { readWindow } from "../plugin/src/snapshot.mjs";

// Count only *known fixture inputs*, never the SDK's projected objects. No
// parentId in these raw events: the projection's relation need not be stored.
const size = (event) => Buffer.byteLength(JSON.stringify(event));
async function measure(total, options = {}) {
  const events = Array.from({ length: 8 }, (_, i) => ({
    type: "message",
    id: `id${i}`,
    timestamp: "2026-12-21T01:02:03.456Z",
    message:
      i === 7
        ? { role: "assistant", content: "" }
        : { role: "user", content: "文🌍あ".repeat(20000), provenance: { kind: "external_user" } },
  }));
  events.at(-1).message.content = "p".repeat(total - events.reduce((n, e) => n + size(e), 0));
  assert.equal(
    events.reduce((n, e) => n + size(e), 0),
    total,
  );
  let sample = 0;
  const sdk = {
    readTranscriptStatsAsync: async () =>
      options.noStats
        ? undefined
        : {
            eventCount: 21,
            maxSeq: 20,
            sizeBytes: 4_000_000,
            lastMutationAtMs: options.moving ? ++sample : 1,
          },
    readSessionTranscriptVisibleMessageDelta: async ({ cursor }) => {
      const i = Number(cursor ?? 0),
        e = events[i];
      if (i === 4 && options.reset) return { kind: "reset", reason: "session_reset" };
      const row = {
        entryId: e.id,
        seq: i + 10 + (options.gap && i >= 4 ? 1 : 0),
        parentId: `derived-${"y".repeat(300)}`,
        createdAt: options.incomplete ? undefined : e.timestamp,
        role: e.message.role,
        message: e.message,
      };
      return {
        kind: "page",
        cursor: String(i + 1),
        entries: [row],
        hasMore: i < events.length - 1,
        serializedBytes:
          size(e) + 1 + (options.padded ? 500 : 0) - (options.short && i === 3 ? 1 : 0),
      };
    },
  };
  const snap = await readWindow(sdk, {}, (op) => op(), undefined, true);
  assert.equal(snap.bytes, undefined);
  return snap.provenLarge;
}
test("T09 mandatory event fields prove a threshold without declaring an exact window", async () => {
  for (const n of [1_499_999, 1_500_000, 1_500_001])
    assert.equal(await measure(n), n >= 1_500_000, String(n));
});
test("T09 no attribution for relations or wire padding; require complete consistent evidence", async () => {
  assert.equal(await measure(1_499_999, { padded: true }), false);
  for (const k of ["moving", "short", "gap", "incomplete", "noStats"])
    assert.equal(await measure(1_500_000, { [k]: true }), false, k);
  await assert.rejects(measure(1_500_001, { reset: true }), /scope-reset/);
});

test("T04/09 matching storage charges alone do not establish UTF-8 (UTF-16 SQLite)", async () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({
    type: "message",
    id: `row-${i}`,
    timestamp: "2026-12-21T00:00:00.000Z",
    message: { role: "user", content: "a".repeat(100_000), provenance: { kind: "external_user" } },
  }));
  const charges = rows.map((row) => Buffer.byteLength(JSON.stringify(row), "utf16le") + 1);
  const total = charges.reduce((a, b) => a + b) - 1;
  assert.ok(total > 1_500_000 && rows.reduce((n, e) => n + size(e), 0) < 1_500_000);
  const snap = await readWindow(
    {
      readTranscriptStatsAsync: async () => ({
        eventCount: rows.length,
        maxSeq: rows.length - 1,
        sizeBytes: total,
      }),
      readSessionTranscriptVisibleMessageDelta: async ({ cursor }) => {
        const i = Number(cursor ?? 0),
          e = rows[i];
        return {
          kind: "page",
          cursor: String(i + 1),
          hasMore: i < rows.length - 1,
          serializedBytes: charges[i],
          entries: [
            {
              entryId: e.id,
              parentId: null,
              createdAt: e.timestamp,
              seq: i + 1,
              role: e.message.role,
              message: e.message,
            },
          ],
        };
      },
    },
    {},
    (op) => op(),
    undefined,
    true,
  );
  assert.equal(snap.bytes, undefined);
  assert.equal(snap.provenLarge, false);
});

test("T04/10 all-message UTF-8 pages retain exact accounting with positive encoding evidence", async () => {
  for (const content of ["a".repeat(2000), "a".repeat(2001), "小".repeat(2001)]) {
    const e = { type: "message", id: "m", timestamp: "t", message: { role: "user", content } };
    const bytes = size(e);
    const snap = await readWindow(
      {
        readTranscriptStatsAsync: async () => ({ eventCount: 1, maxSeq: 0, sizeBytes: bytes }),
        readSessionTranscriptVisibleMessageDelta: async () => ({
          kind: "page",
          cursor: "last",
          hasMore: false,
          serializedBytes: bytes + 1,
          entries: [
            {
              entryId: "m",
              seq: 1,
              role: "user",
              parentId: null,
              createdAt: "t",
              message: e.message,
            },
          ],
        }),
      },
      {},
      (op) => op(),
      undefined,
      true,
    );
    assert.equal(snap.bytes, bytes % 2 || bytes < 2 * content.length ? bytes : undefined);
  }
});

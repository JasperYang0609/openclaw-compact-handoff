import { createHash } from "node:crypto";
import {
  isRecursiveHandoffText,
  isNarrowSyntheticUserText,
  classifyMessageProvenance,
  extractText,
  redactSensitiveText,
  clipUtf16Safe,
} from "../../hooks/compact-handoff/handler.ts";

export const sha = (x) => createHash("sha256").update(x).digest("hex");
export const validTag = (x) => {
  if (typeof x !== "string" || x.length === 0 || x.length > 512) return false;
  for (let i = 0; i < x.length; i++) {
    const n = x.charCodeAt(i);
    if (n <= 32 || n === 127) return false;
  }
  return true;
};
export const natural = (x) => Number.isSafeInteger(x) && x >= 0;
export const check = (ok, reason = "invalid-source") => {
  if (!ok) throw new Refusal(reason);
};
export class Refusal extends Error {}
const limit = 2 * 1024 * 1024;
const rowLimit = 128;
const maxRows = 4096;
const maxPages = 32;
const scanLimit = 32 * 1024 * 1024;
const maxEvidence = 1200;
const minute = 60_000;

export function pressure(entry, ctx) {
  if (
    entry.totalTokensVersion !== 2 ||
    entry.totalTokensFresh !== true ||
    !natural(entry.totalTokens) ||
    ![entry.model, entry.modelProvider, entry.agentHarnessId].every(
      (x) => typeof x === "string" && x.trim() === x && x.length > 0,
    ) ||
    entry.liveModelSwitchPending ||
    (entry.agentRuntimeOverride && entry.agentRuntimeOverride !== entry.agentHarnessId) ||
    (ctx.modelId && ctx.modelId !== entry.model) ||
    (ctx.modelProviderId && ctx.modelProviderId !== entry.modelProvider) ||
    (ctx.harnessId && ctx.harnessId !== entry.agentHarnessId) ||
    (entry.modelOverride && entry.modelOverride !== entry.model) ||
    (entry.providerOverride && entry.providerOverride !== entry.modelProvider)
  )
    return {};
  const provided = ["runtime", "runtime-configured"].includes(entry.contextTokensSource)
    ? entry.contextTokens
    : undefined;
  if (
    ctx.contextWindowSource === "default" ||
    (ctx.contextTokenBudget !== undefined &&
      provided !== undefined &&
      provided !== ctx.contextTokenBudget)
  )
    return {};
  const budget = ctx.contextTokenBudget ?? provided;
  if (!natural(budget) || !budget) return {};
  return { used: entry.totalTokens, limit: budget, ratio: entry.totalTokens / budget };
}

// In 2026.12.15 stats count *all* events, including abandoned branches and
// separators. A completed, independently drained visible projection can prove
// equality only when it accounts for EVERY row and byte. Never extrapolate.
export function exactWindowBytes(a, b, rows, wire) {
  if (
    !a ||
    !b ||
    !natural(rows) ||
    !rows ||
    !natural(wire) ||
    wire <= rows ||
    // Raw events can be indexed from zero. maxSeq is a stable watermark,
    // not the number of events. Require exact counts AND all wire costs.
    a.eventCount !== rows ||
    !natural(a.maxSeq) ||
    ![rows - 1, rows].includes(a.maxSeq) ||
    !natural(a.sizeBytes) ||
    a.sizeBytes + 1 !== wire ||
    ["eventCount", "maxSeq", "sizeBytes", "lastMutationAtMs", "lastObservedMutationAtMs"].some(
      (k) => a[k] !== b[k],
    )
  )
    return undefined;
  return a.sizeBytes - (rows - 1);
}
export function shouldSave(p, bytes, last = {}, now = Date.now(), provenLarge = false) {
  const ratioHit = p.ratio >= 0.65,
    byteHit =
      (natural(bytes) && bytes >= 1_500_000) || (bytes === undefined && provenLarge === true);
  const bucket = p.ratio >= 0.75 ? "high" : "soft";
  if (!ratioHit && !byteHit)
    return {
      save: false,
      reason: p.ratio === undefined || bytes === undefined ? "insufficient-evidence" : "low",
    };
  const delta = now - last.at;
  const down = last.bucket === "high" && bucket === "soft";
  const up =
    bucket === "high" &&
    (last.observed === "soft" ||
      (last.bucket === "high" && natural(last.used) && p.used - last.used >= 10_000));
  const save =
    !natural(last.at) ||
    (!down && (delta < 0 || delta >= 20 * minute || (delta >= 5 * minute && up)));
  return { save, bucket, reason: save ? (ratioHit ? "pressure" : "bytes") : "throttle" };
}

// Only use visible, ordinary text. In particular, role=user does not make a
// cross-session message, tool result or another handoff a human instruction.
function evidence(row) {
  const m = row.message,
    role = m.role;
  if (
    !["user", "assistant"].includes(role) ||
    m.display === false ||
    m.hidden ||
    m.isCommand ||
    m.command ||
    m.metadata?.hidden ||
    m.metadata?.command ||
    m.excludeFromContext ||
    m.openclawModelPlacement ||
    m.isSynthetic ||
    m.isError ||
    m.toolCallId ||
    m.sourceTool ||
    m.sourceSessionKey ||
    m.metadata?.sourceTool ||
    m.metadata?.sourceSessionKey ||
    m.metadata?.runtimeGenerated ||
    m.metadata?.synthetic ||
    m.metadata?.systemGenerated
  )
    return;
  for (const src of [
    m.provenance,
    m.inputProvenance,
    m.metadata?.provenance,
    m.metadata?.inputProvenance,
    m.source,
    m.metadata?.source,
  ]) {
    if (src == null) continue;
    const kind = typeof src === "string" ? src : src.kind;
    if (
      !(role === "user" ? ["external_user", "user", "real_user"] : ["assistant"]).includes(kind) ||
      src.sourceTool ||
      src.sourceSessionKey ||
      src.jobId ||
      src.sourceRole ||
      src.originSessionId ||
      src.internalPluginId ||
      src.sourceRelation ||
      src.completedToolCall ||
      src.sourcePromptPrefix ||
      src.sourceSummary
    )
      return;
  }
  if (m.metadata?.role && m.metadata.role !== role) return;
  const text = extractText(m.content)?.trim();
  if (
    !text ||
    text.startsWith("/") ||
    isNarrowSyntheticUserText(text) ||
    isRecursiveHandoffText(text) ||
    /(?:<\/?compact-handoff(?:-bootstrap)?\b|\[Inter-session message\]|\[OpenClaw exec completion\]|^OpenClaw runtime context:|^# Current Session Handoff — Compact Safe|^\[Compact Handoff Bootstrap\])/im.test(
      text,
    )
  )
    return;
  if (
    classifyMessageProvenance({ message: m }, text) !==
    (role === "user" ? "real_user" : "assistant")
  )
    return;
  // Redact before clipping; clipping cannot expose the prefix of a credential.
  const safe = redactSensitiveText(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ");
  let clipped = clipUtf16Safe(safe.toWellFormed(), maxEvidence);
  // Never split the annotation of a redacted field.
  if (safe.length > maxEvidence) {
    const left = clipped.lastIndexOf("[");
    if (left >= 0 && left > clipped.lastIndexOf("]")) clipped = clipped.slice(0, left);
  }

  return clipped ? { role, text: clipped } : undefined;
}

// Count a minimum, never the size of a re-encoded projection. On the pinned
// host projectVisibleMessageEntry copies id, timestamp and the persisted
// message; seq and parentId may be derived and contribute nothing. Even the
// shortest legal JSON must contain the displayed keys, delimiters and values.
// Escaping or other fields can add bytes, not subtract them. The same two
// delimiter bytes suffice for a string or array. Unknown shapes stay literal.
const envelopeFloor = '{"type":"message","id":"","timestamp":"","message":{"role":"","content":""}}'
  .length;
function minimumEventBytes(row) {
  const { entryId, createdAt, role, message } = row;
  const c = message.content;
  let n = 0;
  if (typeof c === "string") n = Buffer.byteLength(c);
  else if (Array.isArray(c)) {
    for (const part of c)
      if (part?.type === "text" && typeof part.text === "string") n += Buffer.byteLength(part.text);
  } else return 0;
  if (
    !["user", "assistant"].includes(role) ||
    !validTag(createdAt) ||
    !(row.parentId === null || validTag(row.parentId)) ||
    !Object.hasOwn(message, "content") ||
    !Object.hasOwn(message, "role")
  )
    return n;
  n += envelopeFloor + Buffer.byteLength(entryId) + Buffer.byteLength(createdAt) + role.length;
  const source = message.provenance;
  if (
    Object.hasOwn(message, "provenance") &&
    source &&
    typeof source === "object" &&
    !Array.isArray(source) &&
    Object.hasOwn(source, "kind") &&
    typeof source.kind === "string"
  )
    n += ',"provenance":{"kind":""}'.length + Buffer.byteLength(source.kind);
  return n;
}
// Kept in RAM only. Persist a digest, never the cursor, prompt, source ID or
// raw SDK page. On the next turn re-drain exactly the recorded prefix. This
// allows a genuine append without accepting a reset, rewrite or moved anchor.
export async function readWindow(sdk, target, io, prefix, measure = false, previous, resume) {
  const stats = async () => {
    if (!measure || !sdk.readTranscriptStatsAsync) return;
    try {
      return await io(() => sdk.readTranscriptStatsAsync(target));
    } catch (e) {
      if (e instanceof Refusal) throw e;
      return undefined;
    }
  };
  const head = await stats();
  const seen = new Map(),
    hash = createHash("sha256"),
    messages = [];
  let cursor,
    wire = 0,
    retained = 0,
    pages = 0,
    at = 0,
    size = 256_000,
    duplicate = false,
    truncated = false,
    continues = false;
  let rawTail = 0,
    minimum = 0,
    excludesUtf16 = false,
    contiguous = true,
    pageProof = true;
  if (prefix)
    check(
      natural(prefix.count) && prefix.count > 0 && prefix.count <= maxRows,
      "unverified-generation",
    );
  for (;;) {
    check(++pages <= maxPages && wire < scanLimit && seen.size < maxRows, "scan-budget");
    // Stop exactly at the previous anchor even during a new capture. Comparing
    // both the opaque cursor digest and the visible prefix prevents a new
    // reset window from inheriting the old throttle, even with the same ID.
    const stop =
      prefix?.count ??
      Math.min(
        previous?.count > seen.size ? previous.count : maxRows,
        resume?.count > seen.size ? resume.count : maxRows,
      );
    const maxMessages = Math.min(rowLimit, stop - seen.size);
    const p = await io(() =>
      sdk.readSessionTranscriptVisibleMessageDelta({
        ...target,
        ...(cursor ? { cursor } : {}),
        maxMessages,
        maxBytes: size,
        start: "reset-window",
      }),
    );
    if (p?.kind === "reset") throw new Refusal("scope-reset");
    if (p?.kind === "missing") throw new Refusal("missing");
    if (p?.kind === "unavailable") {
      const error = new Refusal("projection-unavailable");
      if (p.reason === "projection_rebuilding" && cursor && seen.size && !duplicate && contiguous)
        error.interrupted = {
          count: seen.size,
          cursorHash: sha(cursor),
          contentHash: hash.copy().digest("hex"),
        };
      throw error;
    }
    check(
      p?.kind === "page" &&
        Array.isArray(p.entries) &&
        p.entries.length <= maxMessages &&
        typeof p.hasMore === "boolean" &&
        typeof p.cursor === "string" &&
        p.cursor.length > 0 &&
        p.cursor.length <= 8192 &&
        natural(p.serializedBytes) &&
        p.serializedBytes <= size,
      "invalid-page",
    );
    if (p.requiredBytes !== undefined) {
      check(
        p.hasMore &&
          p.entries.length === 0 &&
          !p.serializedBytes &&
          natural(p.requiredBytes) &&
          p.requiredBytes > size &&
          p.requiredBytes <= limit,
        "oversize",
      );
      size = p.requiredBytes;
      continue;
    }
    wire += p.serializedBytes;
    check(wire <= scanLimit, "scan-budget");
    check(p.entries.length > 0 || (!cursor && !p.hasMore && !p.serializedBytes), "cursor-stalled");
    const before = seen.size,
      priorMinimum = minimum;
    let stringUnits = 0;
    for (const row of p.entries) {
      check(
        typeof row?.entryId === "string" &&
          row.entryId.length > 0 &&
          row.entryId.length <= 512 &&
          natural(row.seq) &&
          row.seq > 0 &&
          typeof row.role === "string" &&
          row.role === row.message?.role,
        "invalid-entry",
      );
      const encoded = JSON.stringify(row),
        cost = Buffer.byteLength(encoded);
      check(cost <= limit, "oversize");
      const digest = sha(encoded);
      if (seen.has(row.entryId)) {
        check(seen.get(row.entryId) === digest, "entry-replaced");
        duplicate = true;
        continue;
      }
      check(!seen.size || row.seq > at, "order");
      if (seen.size && row.seq !== at + 1) contiguous = false;
      at = row.seq;
      if (measure) {
        minimum += minimumEventBytes(row);
        if (typeof row.message.content === "string") stringUnits += row.message.content.length;
      }
      seen.set(row.entryId, digest);
      hash.update(digest);
      rawTail += cost;
      while (messages.length && rawTail - messages[0].start > limit) {
        retained -= messages.shift().bytes;
        truncated = true;
      }
      const item = evidence(row);
      if (item) {
        const bytes = Buffer.byteLength(item.text);
        messages.push({ ...item, bytes, start: rawTail - cost });
        if (item.text.includes("…[truncated]")) truncated = true;
        retained += bytes;
        while (retained > limit || messages.length > 24) {
          const i = messages.findIndex((item, j) =>
            messages.slice(j + 1).some((next) => next.role === item.role),
          );
          retained -= messages.splice(i < 0 ? 0 : i, 1)[0].bytes;
          truncated = true;
        }
      }
    }
    check(!p.entries.length || p.serializedBytes > 0, "invalid-page");
    const charge = p.serializedBytes - p.entries.length;
    if (charge < minimum - priorMinimum) pageProof = false;
    // On this host, identity payloads can be charged in the database text
    // encoding. UTF-16 events cost an even number of bytes and at least two
    // per string code unit. Use this witness ONLY with complete row equality
    // below: a dropped event would invalidate the separator count. For an
    // ambiguous encoding retain only the independent UTF-8 lower bound.
    if (charge % 2 === 1 || charge < 2 * stringUnits) excludesUtf16 = true;
    check(!p.hasMore || (cursor !== p.cursor && seen.size > before), "cursor-stalled");
    cursor = p.cursor;
    if (resume && seen.size === resume.count)
      check(
        resume.cursorHash === sha(cursor) &&
          resume.contentHash === hash.copy().digest("hex") &&
          !duplicate &&
          contiguous,
        "anchor-changed",
      );
    if (previous && seen.size === previous.count)
      continues =
        previous.cursorHash === sha(cursor) && previous.contentHash === hash.copy().digest("hex");
    if (prefix && seen.size === prefix.count) break;
    if (!p.hasMore) break;
  }
  if (resume) check(seen.size >= resume.count && !duplicate && contiguous, "anchor-changed");
  check(seen.size && messages.some((m) => m.role === "user"), "no-user-evidence");
  const anchor = { count: seen.size, cursorHash: sha(cursor), contentHash: hash.digest("hex") };
  if (prefix)
    check(
      Object.keys(anchor).every((k) => anchor[k] === prefix[k]),
      "anchor-changed",
    );
  const tail = await stats();
  const bytes =
    duplicate || !contiguous || !pageProof || !excludesUtf16 || at !== seen.size
      ? undefined
      : exactWindowBytes(head, tail, seen.size, wire);
  const provenLarge = !!(
    measure &&
    !prefix &&
    !duplicate &&
    contiguous &&
    pageProof &&
    bytes === undefined &&
    minimum >= 1_500_000 &&
    wire - seen.size >= minimum &&
    head &&
    tail &&
    natural(head.eventCount) &&
    head.eventCount >= at &&
    natural(head.maxSeq) &&
    // Visible ordinals are one-based. The history may start at zero.
    at - 1 <= head.maxSeq &&
    natural(head.sizeBytes) &&
    head.sizeBytes >= wire - 1 &&
    ["eventCount", "maxSeq", "sizeBytes", "lastMutationAtMs", "lastObservedMutationAtMs"].every(
      (k) => head[k] === tail[k],
    )
  );
  const fence = async () => {
    const p = await io(() =>
      sdk.readSessionTranscriptVisibleMessageDelta({
        ...target,
        cursor,
        maxMessages: 1,
        maxBytes: 1,
        start: "reset-window",
      }),
    );
    check(
      p?.kind === "page" &&
        typeof p.hasMore === "boolean" &&
        Array.isArray(p.entries) &&
        !p.entries.length &&
        p.cursor === cursor &&
        p.serializedBytes === 0,
      "source-changed",
    );
    check(prefix || (!p.hasMore && !p.requiredBytes), "source-appended");
  };
  return { messages, bytes, provenLarge, anchor, fence, truncated, continues };
}

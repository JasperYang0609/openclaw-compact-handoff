// plugin/src/index.mjs
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { resolveSessionAgentIdStrict } from "openclaw/plugin-sdk/agent-scope-runtime";
import { getRuntimeConfigSnapshot } from "openclaw/plugin-sdk/runtime-config-snapshot";
import {
  parseSqliteSessionFileMarker,
  readTranscriptStatsAsync
} from "openclaw/plugin-sdk/session-store-runtime";
import { readSessionTranscriptVisibleMessageDelta } from "openclaw/plugin-sdk/context-engine-transcript-runtime";

// plugin/src/snapshot.mjs
import { createHash as createHash2 } from "node:crypto";

// hooks/compact-handoff/handler.ts
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
var HOOK_NAME = "compact-handoff";
var MAX_HANDOFF_BODY_CHARS = 8e3, MAX_CURRENT_HANDOFF_FILE_BYTES = MAX_HANDOFF_BODY_CHARS * 4;
var MAX_SESSION_TAIL_BYTES = 2 * 1024 * 1024;
var MAX_STATE_FILE_BYTES = 32 * 1024, MAX_INDEX_FILE_BYTES = 512 * 1024, MAX_SESSIONS_STORE_BYTES = 8 * 1024 * 1024;
var STATE_CORRUPT_RETENTION_MS = 10080 * 60 * 1e3;
var EARLY_HARD_MIN_INTERVAL_MS = 300 * 1e3, EARLY_REFRESH_INTERVAL_MS = 1200 * 1e3, EARLY_TRANSCRIPT_BYTES = 1500 * 1e3;
var ARCHIVE_RETENTION_MS = 720 * 60 * 60 * 1e3;
var HANDOFF_INJECTION_TTL_MS = 1440 * 60 * 1e3;
var FILE_LOCK_WAIT_MS = 5e3, FILE_LOCK_STALE_MS = 120 * 1e3, FILE_LOCK_RETRY_MS = 10;
function logWarn(message, error) {
  let code2;
  typeof error == "object" && error && "code" in error && typeof error.code == "string" ? code2 = error.code : error instanceof SyntaxError ? code2 = "SyntaxError" : error instanceof Error ? code2 = "Error" : error && (code2 = "unknown-error"), console.warn(`[${HOOK_NAME}] ${message}${code2 ? ` (${code2})` : ""}`);
}
async function syncDirectory(dirPath) {
  let handle;
  try {
    handle = await fs.open(dirPath, "r"), await handle.sync();
  } catch {
  } finally {
    await handle?.close().catch(() => {
    });
  }
}
async function writeFileAtomic(filePath, content, beforeCommit) {
  let dirPath = path.dirname(filePath);
  await fs.mkdir(dirPath, { recursive: !0 });
  let tempPath = path.join(
    dirPath,
    `.${path.basename(filePath)}.tmp-${Date.now()}-${process.pid}-${randomUUID()}`
  ), handle;
  try {
    handle = await fs.open(tempPath, "wx", 384), await handle.writeFile(content, "utf8"), await handle.sync(), await handle.close(), handle = void 0, beforeCommit?.(), await fs.rename(tempPath, filePath), await syncDirectory(dirPath);
  } catch (error) {
    throw await handle?.close().catch(() => {
    }), await fs.unlink(tempPath).catch(() => {
    }), error;
  }
}
function fileLockError(message, code2) {
  return Object.assign(new Error(message), { code: code2 });
}
async function lockOwnerAppearsAlive(lockPath) {
  let raw;
  try {
    raw = (await readBoundedRegularFile(lockPath, 4096)).text;
  } catch {
    return;
  }
  let pid;
  try {
    pid = JSON.parse(raw).pid;
  } catch {
    return;
  }
  if (!(!Number.isSafeInteger(pid) || Number(pid) <= 0))
    try {
      return process.kill(Number(pid), 0), !0;
    } catch (error) {
      return error?.code !== "ESRCH";
    }
}
function assertSafeLockArtifact(stat) {
  let currentUid = typeof process.getuid == "function" ? process.getuid() : void 0;
  if (!stat.isFile() || stat.isSymbolicLink() || currentUid !== void 0 && stat.uid !== currentUid || (stat.mode & 63) !== 0 || stat.size > 4096)
    throw fileLockError("unsafe compact-handoff lock file", "ELOCKUNSAFE");
}
async function removeFilesystemLockIfOwned(lockPath, expectedIdentity) {
  let current;
  try {
    current = await fs.lstat(lockPath);
  } catch (error) {
    if (error?.code === "ENOENT") return !1;
    throw error;
  }
  return current.dev !== expectedIdentity.dev || current.ino !== expectedIdentity.ino ? !1 : (await fs.unlink(lockPath), await syncDirectory(path.dirname(lockPath)), !0);
}
async function recoveryMarkerBlocks(recoveryPath) {
  let marker;
  try {
    marker = await fs.lstat(recoveryPath);
  } catch (error) {
    if (error?.code === "ENOENT") return !1;
    throw error;
  }
  assertSafeLockArtifact(marker);
  let ownerAlive = await lockOwnerAppearsAlive(recoveryPath);
  if (ownerAlive === !1)
    throw fileLockError(
      "stale compact-handoff recovery marker requires manual removal",
      "ELOCKRECOVERY"
    );
  if (ownerAlive === void 0 && Date.now() - marker.mtimeMs >= FILE_LOCK_STALE_MS)
    throw fileLockError("invalid compact-handoff recovery marker", "ELOCKUNSAFE");
  return !0;
}
async function createRecoveryClaim(recoveryPath, targetIdentity) {
  let handle, identity2;
  try {
    handle = await fs.open(
      recoveryPath,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
      384
    );
    let stat = await handle.stat();
    return assertSafeRegularFileStat(stat, 4096), identity2 = { dev: stat.dev, ino: stat.ino }, await handle.writeFile(`${JSON.stringify({
      pid: process.pid,
      createdAtMs: Date.now(),
      targetDev: targetIdentity.dev,
      targetIno: targetIdentity.ino
    })}
`, "utf8"), await handle.sync(), await syncDirectory(path.dirname(recoveryPath)), { handle, identity: identity2 };
  } catch (error) {
    if (await handle?.close().catch(() => {
    }), identity2 && await removeFilesystemLockIfOwned(recoveryPath, identity2).catch(() => {
    }), error?.code === "EEXIST") return;
    throw error;
  }
}
async function releaseFilesystemLockClaim(lockPath, claim) {
  await claim.handle.close().catch(() => {
  }), await removeFilesystemLockIfOwned(lockPath, claim.identity);
}
async function withFilesystemLock(lockPath, task, checkWait) {
  await fs.mkdir(path.dirname(lockPath), { recursive: !0 });
  let recoveryPath = `${lockPath}.recovery`, startedAt = Date.now(), handle, lockIdentity;
  for (; !handle; ) {
    if (checkWait?.(), await recoveryMarkerBlocks(recoveryPath)) {
      if (Date.now() - startedAt >= FILE_LOCK_WAIT_MS)
        throw fileLockError("timed out waiting for compact-handoff lock recovery", "ELOCKTIMEOUT");
      await new Promise((resolve) => setTimeout(resolve, FILE_LOCK_RETRY_MS));
      continue;
    }
    let createdInAttempt = !1, attemptIdentity;
    lockIdentity = void 0;
    try {
      let createdHandle = await fs.open(
        lockPath,
        fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
        384
      );
      handle = createdHandle, createdInAttempt = !0;
      let stat = await createdHandle.stat();
      if (assertSafeRegularFileStat(stat, 4096), attemptIdentity = { dev: stat.dev, ino: stat.ino }, lockIdentity = attemptIdentity, await createdHandle.writeFile(`${JSON.stringify({ pid: process.pid, createdAtMs: Date.now() })}
`, "utf8"), await createdHandle.sync(), await syncDirectory(path.dirname(lockPath)), await recoveryMarkerBlocks(recoveryPath)) {
        if (await createdHandle.close().catch(() => {
        }), handle = void 0, await removeFilesystemLockIfOwned(lockPath, attemptIdentity), createdInAttempt = !1, lockIdentity = void 0, Date.now() - startedAt >= FILE_LOCK_WAIT_MS)
          throw fileLockError("timed out waiting for compact-handoff lock recovery", "ELOCKTIMEOUT");
        await new Promise((resolve) => setTimeout(resolve, FILE_LOCK_RETRY_MS));
        continue;
      }
    } catch (error) {
      if (await handle?.close().catch(() => {
      }), handle = void 0, createdInAttempt && attemptIdentity && await removeFilesystemLockIfOwned(lockPath, attemptIdentity).catch(() => {
      }), lockIdentity = void 0, error?.code !== "EEXIST") throw error;
      let existing;
      try {
        existing = await fs.lstat(lockPath);
      } catch (lstatError) {
        if (lstatError?.code === "ENOENT") continue;
        throw lstatError;
      }
      if (!existing) continue;
      if (assertSafeLockArtifact(existing), Date.now() - existing.mtimeMs >= FILE_LOCK_STALE_MS && await lockOwnerAppearsAlive(lockPath) === !1) {
        let targetIdentity = { dev: existing.dev, ino: existing.ino }, recoveryClaim = await createRecoveryClaim(recoveryPath, targetIdentity);
        if (recoveryClaim) {
          try {
            let latest;
            try {
              latest = await fs.lstat(lockPath);
            } catch (latestError) {
              if (latestError?.code === "ENOENT") continue;
              throw latestError;
            }
            if (!latest || latest.dev !== targetIdentity.dev || latest.ino !== targetIdentity.ino || Date.now() - latest.mtimeMs < FILE_LOCK_STALE_MS || await lockOwnerAppearsAlive(lockPath) !== !1) continue;
            await fs.unlink(lockPath).catch((unlinkError) => {
              if (unlinkError?.code !== "ENOENT") throw unlinkError;
            }), await syncDirectory(path.dirname(lockPath));
          } finally {
            await releaseFilesystemLockClaim(recoveryPath, recoveryClaim);
          }
          continue;
        }
      }
      if (Date.now() - startedAt >= FILE_LOCK_WAIT_MS)
        throw fileLockError("timed out waiting for compact-handoff lock", "ELOCKTIMEOUT");
      await new Promise((resolve) => setTimeout(resolve, FILE_LOCK_RETRY_MS));
    }
  }
  let acquiredHandle = handle, acquiredIdentity = lockIdentity;
  if (!acquiredIdentity)
    throw await acquiredHandle.close().catch(() => {
    }), fileLockError("compact-handoff lock identity unavailable", "ELOCKINVALID");
  try {
    return await task();
  } finally {
    await acquiredHandle.close().catch(() => {
    });
    try {
      await removeFilesystemLockIfOwned(lockPath, acquiredIdentity) || logWarn("compact-handoff lock ownership changed before release", fileLockError(
        "compact-handoff lock ownership changed before release",
        "ELOCKLOST"
      ));
    } catch (error) {
      error?.code !== "ENOENT" && logWarn("failed to release compact-handoff lock", error);
    }
  }
}
function extractText(content) {
  if (typeof content == "string") return content;
  if (!Array.isArray(content)) return;
  let chunks = [];
  for (let block of content) {
    if (!block || typeof block != "object") continue;
    let candidate = block;
    candidate.type === "text" && typeof candidate.text == "string" && chunks.push(candidate.text);
  }
  return chunks.join(`
`).trim() || void 0;
}
function metadataProvenance(entry) {
  let message = entry?.message || {}, metadataObjects = [entry?.metadata, message.metadata].filter(
    (value) => value && typeof value == "object"
  );
  if (metadataObjects.some((metadata) => metadata.synthetic === !0 || metadata.systemGenerated === !0))
    return "synthetic_system";
  if (metadataObjects.some((metadata) => metadata.runtimeGenerated === !0)) return "tool_or_runtime";
  let values = [entry?.source, entry?.provenance, message.source, message.provenance];
  for (let metadata of metadataObjects)
    values.push(metadata.source, metadata.origin, metadata.kind, metadata.type, metadata.category, metadata.provenance);
  let tags = values.filter((value) => typeof value == "string").map((value) => value.trim().toLowerCase().replace(/[ -]+/g, "_"));
  if (tags.some((tag) => (/* @__PURE__ */ new Set([
    "system",
    "synthetic",
    "synthetic_system",
    "gateway",
    "gateway_notice",
    "system_notice",
    "memory_flush",
    "compaction",
    "compact_handoff",
    "bootstrap",
    "approval_timeout"
  ])).has(tag))) return "synthetic_system";
  if (tags.some((tag) => (/* @__PURE__ */ new Set([
    "tool",
    "tool_result",
    "runtime",
    "command",
    "command_notification",
    "async_command",
    "async_command_notification"
  ])).has(tag))) return "tool_or_runtime";
  if (tags.includes("assistant")) return "assistant";
  if (tags.includes("real_user") || tags.includes("user")) return "real_user";
}
function isNarrowSyntheticUserText(text) {
  let normalized = text.trim();
  return /^Approval request (?:[A-Za-z0-9_.:-]+ )?(?:timed out|expired)(?: before a response was received)?\.?$/i.test(normalized) || /^Pre-compaction memory flush\. Store durable memories now\.?$/i.test(normalized) || /^\[Async command (?:completed|notification)\]/i.test(normalized) || /^Gateway (?:notice|system notice): (?:configuration reload completed|configuration reload failed|gateway restart completed|gateway startup completed)\.?$/i.test(normalized) ? !0 : /^System (?:notice|notification): runtime maintenance completed\.?$/i.test(normalized);
}
function classifyMessageProvenance(entry, text) {
  let message = entry?.message || {}, fromMetadata = metadataProvenance(entry);
  if (fromMetadata) return fromMetadata;
  let role = message.role;
  return role === "system" ? "synthetic_system" : role === "tool" || role === "function" ? "tool_or_runtime" : role === "assistant" ? "assistant" : role === "user" ? isNarrowSyntheticUserText(text) ? "synthetic_system" : "real_user" : "unknown";
}
function isRecursiveHandoffText(text) {
  let normalized = text.trimStart();
  return /^(?:# Compact Handoff|# Current Session Handoff — Compact Safe)(?:\r?\n|$)/i.test(normalized) || /^(?:\[Compact Handoff Bootstrap\]|<compact-handoff-bootstrap>)(?:\r?\n|$)/i.test(normalized) ? !0 : /^(?:#{1,6}[ \t]*)?(?:`{1,3})?memory\/session_handoffs\/[^\r\n`]+(?:`{1,3})?[ \t]*\r?\n(?:[ \t]*\r?\n)*# (?:Compact Handoff|Current Session Handoff — Compact Safe)(?:\r?\n|$)/i.test(normalized);
}
function utf16SafePrefix(text, maxChars) {
  let end = Math.max(0, Math.min(text.length, Math.floor(maxChars)));
  if (end > 0 && end < text.length) {
    let last = text.charCodeAt(end - 1), next = text.charCodeAt(end);
    last >= 55296 && last <= 56319 && next >= 56320 && next <= 57343 && (end -= 1);
  }
  return text.slice(0, end);
}
function clipUtf16Safe(text, maxChars, marker = `
…[truncated]`) {
  let cap = Math.max(0, Math.floor(maxChars));
  if (text.length <= cap) return text;
  let boundedMarker = utf16SafePrefix(marker, cap);
  return `${utf16SafePrefix(text, cap - boundedMarker.length)}${boundedMarker}`;
}
function isEscapedAt(text, index) {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}
function shellContinuationBefore(input, newlineIndex) {
  let cursor = newlineIndex - 1;
  cursor >= 0 && input[cursor] === "\r" && (cursor -= 1);
  let backslashes = 0;
  for (; cursor >= 0 && input[cursor] === "\\"; )
    backslashes += 1, cursor -= 1;
  return backslashes % 2 === 1;
}
function headerContinuesAfterNewline(input, newlineIndex) {
  let continuationStart = newlineIndex + 1;
  return input[continuationStart] === " " || input[continuationStart] === "	" || shellContinuationBefore(input, newlineIndex);
}
function continuedHeaderValueEnd(input, firstNewlineIndex) {
  let newlineIndex = firstNewlineIndex;
  for (; headerContinuesAfterNewline(input, newlineIndex); ) {
    let nextNewlineIndex = input.indexOf(`
`, newlineIndex + 1);
    if (nextNewlineIndex < 0) return input.length;
    newlineIndex = nextNewlineIndex;
  }
  return newlineIndex;
}
function shellLineSplicesEnd(input, start) {
  let cursor = start;
  for (; input[cursor] === "\\"; ) {
    if (input[cursor + 1] === `
`) {
      cursor += 2;
      continue;
    }
    if (input[cursor + 1] === "\r" && input[cursor + 2] === `
`) {
      cursor += 3;
      continue;
    }
    break;
  }
  return cursor;
}
function startsDynamicShellExpansion(input, index) {
  let char = input[index];
  if (char === "`") return !0;
  if (char !== "$" && char !== "<" && char !== ">") return !1;
  let next = input[shellLineSplicesEnd(input, index + 1)];
  return char === "$" && (next === "(" || next === "{") || (char === "<" || char === ">") && next === "(";
}
function shellWordEnd(input, start) {
  let quote, cursor = start;
  for (; cursor < input.length; ) {
    let char = input[cursor];
    if (startsDynamicShellExpansion(input, cursor)) return input.length;
    if (quote) {
      char === quote && !isEscapedAt(input, cursor) && (quote = void 0), cursor += 1;
      continue;
    }
    if ((char === '"' || char === "'") && !isEscapedAt(input, cursor)) {
      quote = char, cursor += 1;
      continue;
    }
    if (char === "\\") {
      if (input[cursor + 1] === `
`) {
        cursor += 2;
        continue;
      }
      if (input[cursor + 1] === "\r" && input[cursor + 2] === `
`) {
        cursor += 3;
        continue;
      }
      cursor += cursor + 1 < input.length ? 2 : 1;
      continue;
    }
    if (/\s/.test(char)) return cursor;
    cursor += 1;
  }
  return input.length;
}
function hasShellAdjacency(input, index) {
  let char = input[index];
  return !!char && !/\s/.test(char);
}
function credentialHeaderValueSpan(input, valueStart, enclosingQuote) {
  if (enclosingQuote) {
    for (let index = valueStart; index < input.length; index += 1) {
      if (startsDynamicShellExpansion(input, index))
        return {
          valueEnd: input.length,
          replacementSuffix: enclosingQuote
        };
      if (input[index] !== enclosingQuote || isEscapedAt(input, index)) continue;
      let afterClosingQuote = index + 1, nextNewlineIndex = input.indexOf(`
`, afterClosingQuote);
      return nextNewlineIndex >= 0 && headerContinuesAfterNewline(input, nextNewlineIndex) ? {
        valueEnd: continuedHeaderValueEnd(input, nextNewlineIndex),
        replacementSuffix: enclosingQuote
      } : hasShellAdjacency(input, afterClosingQuote) ? {
        valueEnd: shellWordEnd(input, afterClosingQuote),
        replacementSuffix: enclosingQuote
      } : { valueEnd: index, replacementSuffix: "" };
    }
    return { valueEnd: input.length, replacementSuffix: "" };
  }
  let newlineIndex = input.indexOf(`
`, valueStart);
  if (newlineIndex < 0) return { valueEnd: input.length, replacementSuffix: "" };
  let continuedEnd = continuedHeaderValueEnd(input, newlineIndex);
  return continuedEnd !== newlineIndex ? {
    valueEnd: continuedEnd,
    replacementSuffix: ""
  } : { valueEnd: newlineIndex, replacementSuffix: "" };
}
function redactCookieHeaders(input) {
  let headerPattern = /(?:(["'])(?:Cookie|Set-Cookie)\1|\b(?:Cookie|Set-Cookie)\b)\s*[:=]\s*/gi, output = "", cursor = 0;
  for (; ; ) {
    headerPattern.lastIndex = cursor;
    let match = headerPattern.exec(input);
    if (!match) break;
    let valueStart = headerPattern.lastIndex, valueQuote = (input[valueStart] === '"' || input[valueStart] === "'") && !isEscapedAt(input, valueStart) ? input[valueStart] : void 0, preceding = match.index > 0 ? input[match.index - 1] : void 0, enclosingQuote = valueQuote || (!valueQuote && (preceding === '"' || preceding === "'") ? preceding : void 0), replacementStart = valueQuote ? valueStart + 1 : valueStart, { valueEnd, replacementSuffix } = credentialHeaderValueSpan(
      input,
      replacementStart,
      enclosingQuote
    );
    output += `${input.slice(cursor, replacementStart)}[REDACTED]${replacementSuffix}`, cursor = valueEnd;
  }
  return `${output}${input.slice(cursor)}`;
}
function redactAuthorizationHeaders(input) {
  let headerPattern = /(?:(["'])(?:Proxy-)?Authorization\1|\b(?:Proxy-)?Authorization\b)\s*[:=]\s*/gi, output = "", cursor = 0;
  for (; ; ) {
    headerPattern.lastIndex = cursor;
    let match = headerPattern.exec(input);
    if (!match) break;
    let valueStart = headerPattern.lastIndex, valueQuote = (input[valueStart] === '"' || input[valueStart] === "'") && !isEscapedAt(input, valueStart) ? input[valueStart] : void 0, preceding = match.index > 0 ? input[match.index - 1] : void 0, enclosingQuote = valueQuote || (!valueQuote && (preceding === '"' || preceding === "'") ? preceding : void 0), replacementStart = valueQuote ? valueStart + 1 : valueStart, { valueEnd, replacementSuffix } = credentialHeaderValueSpan(
      input,
      replacementStart,
      enclosingQuote
    );
    output += `${input.slice(cursor, replacementStart)}[REDACTED]${replacementSuffix}`, cursor = valueEnd;
  }
  return `${output}${input.slice(cursor)}`;
}
function hasShellSplicedCredentialAssignment(input) {
  let lastSpliceOffset = -1, removedLength = 0, normalized = input.replace(/\\(?:\r\n|\n)/g, (splice, offset) => (lastSpliceOffset = offset - removedLength, removedLength += splice.length, ""));
  if (lastSpliceOffset < 0) return !1;
  let firstAssignment = /(?:(["'])(?:(?:Proxy-)?Authorization|(?:Set-)?Cookie)\1|\b(?:(?:Proxy-)?Authorization|(?:Set-)?Cookie)\b)\s*[:=]\s*/i.exec(normalized);
  return firstAssignment !== null && firstAssignment.index <= lastSpliceOffset;
}
function redactHeaderText(input) {
  return hasShellSplicedCredentialAssignment(input) ? "[REDACTED_SHELL_SPLICED_HEADER]" : redactAuthorizationHeaders(redactCookieHeaders(input));
}
var MAX_STRUCTURED_REDACTION_DEPTH = 64, CREDENTIAL_HEADER_KEY = /^(?:(?:Proxy-)?Authorization|(?:Set-)?Cookie)$/i;
function parseJsonValue(input) {
  try {
    return { value: JSON.parse(input) };
  } catch {
    return;
  }
}
function sanitizeStructuredJsonValue(value, depth) {
  if (depth > MAX_STRUCTURED_REDACTION_DEPTH) return "[REDACTED_STRUCTURED_DEPTH]";
  if (typeof value == "string") {
    let nested = parseJsonValue(value);
    if (!nested || nested.value === null || typeof nested.value != "object" && typeof nested.value != "string")
      return redactHeaderText(value);
    try {
      return JSON.stringify(sanitizeStructuredJsonValue(nested.value, depth + 1)) ?? "[REDACTED_STRUCTURED_DATA]";
    } catch {
      return "[REDACTED_STRUCTURED_DATA]";
    }
  }
  if (Array.isArray(value))
    return value.map((entry) => sanitizeStructuredJsonValue(entry, depth + 1));
  if (value !== null && typeof value == "object") {
    let output = /* @__PURE__ */ Object.create(null);
    for (let key of Object.keys(value)) {
      let entry = value[key];
      output[key] = CREDENTIAL_HEADER_KEY.test(key) ? "[REDACTED]" : sanitizeStructuredJsonValue(entry, depth + 1);
    }
    return output;
  }
  return value;
}
function redactStructuredHeaderData(input) {
  let parsed = parseJsonValue(input);
  if (parsed)
    try {
      return JSON.stringify(sanitizeStructuredJsonValue(parsed.value, 0)) ?? "[REDACTED_STRUCTURED_DATA]";
    } catch {
      return "[REDACTED_STRUCTURED_DATA]";
    }
}
function redactSensitiveText(input) {
  return (redactStructuredHeaderData(input) ?? redactHeaderText(input)).replace(/-----BEGIN(?: [A-Z0-9]+)* PRIVATE KEY-----[\s\S]*?(?:-----END(?: [A-Z0-9]+)* PRIVATE KEY-----|$)/g, "[REDACTED_PRIVATE_KEY]").replace(/(["'](?:service[_ -]?role[_ -]?key|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|bearer)["']\s*:\s*)["'][^"'\r\n]+["']/gi, '$1"[REDACTED]"').replace(/\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g, "[REDACTED_GITHUB_TOKEN]").replace(/\bxox[a-zA-Z]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]").replace(/([?&](?:token|key|secret|password|signature)=)[^&#\s]+/gi, "$1[REDACTED]").replace(/(service[_ -]?role[_ -]?key|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|bearer)\s*[:=]\s*["']?[^"'\s`]+/gi, "$1: [REDACTED]").replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_JWT]").replace(/\b(sk|ntn|sb|AIza)[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_KEY]").replace(/\b[A-Za-z0-9_-]{80,}\b/g, "[REDACTED_LONG_TOKEN]");
}
function noFollowReadFlags() {
  let noFollow = typeof fsConstants.O_NOFOLLOW == "number" ? fsConstants.O_NOFOLLOW : 0;
  return fsConstants.O_RDONLY | noFollow;
}
function assertSafeRegularFileStat(stat, maxBytes) {
  let currentUid = typeof process.getuid == "function" ? process.getuid() : void 0;
  if (!stat.isFile())
    throw Object.assign(new Error("file is not regular"), { code: "EINVAL" });
  if (currentUid !== void 0 && stat.uid !== currentUid)
    throw Object.assign(new Error("file owner mismatch"), { code: "EACCES" });
  if ((stat.mode & 18) !== 0)
    throw Object.assign(new Error("file is group/world writable"), { code: "EACCES" });
  if (!Number.isSafeInteger(stat.size) || stat.size < 0 || stat.size > maxBytes)
    throw Object.assign(new Error("file exceeds byte limit"), { code: "EFBIG" });
}
function assertStableFileSnapshot(before, after, maxBytes) {
  if (assertSafeRegularFileStat(after, maxBytes), before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs)
    throw Object.assign(new Error("file changed during read"), { code: "ESTALE" });
}
async function readBoundedRegularFile(filePath, maxBytes) {
  let handle = await fs.open(filePath, noFollowReadFlags());
  try {
    let stat = await handle.stat();
    if (assertSafeRegularFileStat(stat, maxBytes), stat.size === 0) return { text: "", mtimeMs: stat.mtimeMs, size: 0 };
    let buffer = Buffer.alloc(stat.size), { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    if (bytesRead !== stat.size)
      throw Object.assign(new Error("short regular-file read"), { code: "EIO" });
    let postReadStat = await handle.stat();
    return assertStableFileSnapshot(stat, postReadStat, maxBytes), {
      text: buffer.toString("utf8"),
      mtimeMs: postReadStat.mtimeMs,
      size: postReadStat.size
    };
  } finally {
    await handle.close().catch(() => {
    });
  }
}

// plugin/src/snapshot.mjs
var sha = (x) => createHash2("sha256").update(x).digest("hex"), validTag = (x) => {
  if (typeof x != "string" || x.length === 0 || x.length > 512) return !1;
  for (let i = 0; i < x.length; i++) {
    let n = x.charCodeAt(i);
    if (n <= 32 || n === 127) return !1;
  }
  return !0;
}, natural = (x) => Number.isSafeInteger(x) && x >= 0, check = (ok, reason = "invalid-source") => {
  if (!ok) throw new Refusal(reason);
}, Refusal = class extends Error {
}, limit = 2 * 1024 * 1024, rowLimit = 128, maxRows = 4096, maxPages = 32, scanLimit = 32 * 1024 * 1024, maxEvidence = 1200, minute = 6e4;
function pressure(entry, ctx) {
  if (entry.totalTokensVersion !== 2 || entry.totalTokensFresh !== !0 || !natural(entry.totalTokens) || ![entry.model, entry.modelProvider, entry.agentHarnessId].every(
    (x) => typeof x == "string" && x.trim() === x && x.length > 0
  ) || entry.liveModelSwitchPending || entry.agentRuntimeOverride && entry.agentRuntimeOverride !== entry.agentHarnessId || ctx.modelId && ctx.modelId !== entry.model || ctx.modelProviderId && ctx.modelProviderId !== entry.modelProvider || ctx.harnessId && ctx.harnessId !== entry.agentHarnessId || entry.modelOverride && entry.modelOverride !== entry.model || entry.providerOverride && entry.providerOverride !== entry.modelProvider)
    return {};
  let provided = ["runtime", "runtime-configured"].includes(entry.contextTokensSource) ? entry.contextTokens : void 0;
  if (ctx.contextWindowSource === "default" || ctx.contextTokenBudget !== void 0 && provided !== void 0 && provided !== ctx.contextTokenBudget)
    return {};
  let budget = ctx.contextTokenBudget ?? provided;
  return !natural(budget) || !budget ? {} : { used: entry.totalTokens, limit: budget, ratio: entry.totalTokens / budget };
}
function exactWindowBytes(a, b, rows, wire) {
  if (!(!a || !b || !natural(rows) || !rows || !natural(wire) || wire <= rows || // Raw events can be indexed from zero. maxSeq is a stable watermark,
  // not the number of events. Require exact counts AND all wire costs.
  a.eventCount !== rows || !natural(a.maxSeq) || ![rows - 1, rows].includes(a.maxSeq) || !natural(a.sizeBytes) || a.sizeBytes + 1 !== wire || ["eventCount", "maxSeq", "sizeBytes", "lastMutationAtMs", "lastObservedMutationAtMs"].some(
    (k) => a[k] !== b[k]
  )))
    return a.sizeBytes - (rows - 1);
}
function shouldSave(p, bytes, last = {}, now = Date.now(), provenLarge = !1) {
  let ratioHit = p.ratio >= 0.65, byteHit = natural(bytes) && bytes >= 15e5 || bytes === void 0 && provenLarge === !0, bucket = p.ratio >= 0.75 ? "high" : "soft";
  if (!ratioHit && !byteHit)
    return {
      save: !1,
      reason: p.ratio === void 0 || bytes === void 0 ? "insufficient-evidence" : "low"
    };
  let delta = now - last.at, down = last.bucket === "high" && bucket === "soft", up = bucket === "high" && (last.observed === "soft" || last.bucket === "high" && natural(last.used) && p.used - last.used >= 1e4), save = !natural(last.at) || !down && (delta < 0 || delta >= 20 * minute || delta >= 5 * minute && up);
  return { save, bucket, reason: save ? ratioHit ? "pressure" : "bytes" : "throttle" };
}
function evidence(row) {
  let m = row.message, role = m.role;
  if (!["user", "assistant"].includes(role) || m.display === !1 || m.hidden || m.isCommand || m.command || m.metadata?.hidden || m.metadata?.command || m.excludeFromContext || m.openclawModelPlacement || m.isSynthetic || m.isError || m.toolCallId || m.sourceTool || m.sourceSessionKey || m.metadata?.sourceTool || m.metadata?.sourceSessionKey || m.metadata?.runtimeGenerated || m.metadata?.synthetic || m.metadata?.systemGenerated)
    return;
  for (let src of [
    m.provenance,
    m.inputProvenance,
    m.metadata?.provenance,
    m.metadata?.inputProvenance,
    m.source,
    m.metadata?.source
  ]) {
    if (src == null) continue;
    let kind = typeof src == "string" ? src : src.kind;
    if (!(role === "user" ? ["external_user", "user", "real_user"] : ["assistant"]).includes(kind) || src.sourceTool || src.sourceSessionKey || src.jobId || src.sourceRole || src.originSessionId || src.internalPluginId || src.sourceRelation || src.completedToolCall || src.sourcePromptPrefix || src.sourceSummary)
      return;
  }
  if (m.metadata?.role && m.metadata.role !== role) return;
  let text = extractText(m.content)?.trim();
  if (!text || text.startsWith("/") || isNarrowSyntheticUserText(text) || isRecursiveHandoffText(text) || /(?:<\/?compact-handoff(?:-bootstrap)?\b|\[Inter-session message\]|\[OpenClaw exec completion\]|^OpenClaw runtime context:|^# Current Session Handoff — Compact Safe|^\[Compact Handoff Bootstrap\])/im.test(
    text
  ) || classifyMessageProvenance({ message: m }, text) !== (role === "user" ? "real_user" : "assistant"))
    return;
  let safe = redactSensitiveText(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " "), clipped = clipUtf16Safe(safe.toWellFormed(), maxEvidence);
  if (safe.length > maxEvidence) {
    let left = clipped.lastIndexOf("[");
    left >= 0 && left > clipped.lastIndexOf("]") && (clipped = clipped.slice(0, left));
  }
  return clipped ? { role, text: clipped } : void 0;
}
var envelopeFloor = 76;
function minimumEventBytes(row) {
  let { entryId, createdAt, role, message } = row, c = message.content, n = 0;
  if (typeof c == "string") n = Buffer.byteLength(c);
  else if (Array.isArray(c))
    for (let part of c)
      part?.type === "text" && typeof part.text == "string" && (n += Buffer.byteLength(part.text));
  else return 0;
  if (!["user", "assistant"].includes(role) || !validTag(createdAt) || !(row.parentId === null || validTag(row.parentId)) || !Object.hasOwn(message, "content") || !Object.hasOwn(message, "role"))
    return n;
  n += envelopeFloor + Buffer.byteLength(entryId) + Buffer.byteLength(createdAt) + role.length;
  let source = message.provenance;
  return Object.hasOwn(message, "provenance") && source && typeof source == "object" && !Array.isArray(source) && Object.hasOwn(source, "kind") && typeof source.kind == "string" && (n += 25 + Buffer.byteLength(source.kind)), n;
}
async function readWindow(sdk, target, io, prefix, measure = !1, previous, resume) {
  let stats = async () => {
    if (!(!measure || !sdk.readTranscriptStatsAsync))
      try {
        return await io(() => sdk.readTranscriptStatsAsync(target));
      } catch (e) {
        if (e instanceof Refusal) throw e;
        return;
      }
  }, head = await stats(), seen = /* @__PURE__ */ new Map(), hash = createHash2("sha256"), messages = [], cursor, wire = 0, retained = 0, pages = 0, at = 0, size = 256e3, duplicate = !1, truncated = !1, continues = !1, rawTail = 0, minimum = 0, excludesUtf16 = !1, contiguous = !0, pageProof = !0;
  for (prefix && check(
    natural(prefix.count) && prefix.count > 0 && prefix.count <= maxRows,
    "unverified-generation"
  ); ; ) {
    check(++pages <= maxPages && wire < scanLimit && seen.size < maxRows, "scan-budget");
    let stop = prefix?.count ?? Math.min(
      previous?.count > seen.size ? previous.count : maxRows,
      resume?.count > seen.size ? resume.count : maxRows
    ), maxMessages = Math.min(rowLimit, stop - seen.size), p = await io(
      () => sdk.readSessionTranscriptVisibleMessageDelta({
        ...target,
        ...cursor ? { cursor } : {},
        maxMessages,
        maxBytes: size,
        start: "reset-window"
      })
    );
    if (p?.kind === "reset") throw new Refusal("scope-reset");
    if (p?.kind === "missing") throw new Refusal("missing");
    if (p?.kind === "unavailable") {
      let error = new Refusal("projection-unavailable");
      throw p.reason === "projection_rebuilding" && cursor && seen.size && !duplicate && contiguous && (error.interrupted = {
        count: seen.size,
        cursorHash: sha(cursor),
        contentHash: hash.copy().digest("hex")
      }), error;
    }
    if (check(
      p?.kind === "page" && Array.isArray(p.entries) && p.entries.length <= maxMessages && typeof p.hasMore == "boolean" && typeof p.cursor == "string" && p.cursor.length > 0 && p.cursor.length <= 8192 && natural(p.serializedBytes) && p.serializedBytes <= size,
      "invalid-page"
    ), p.requiredBytes !== void 0) {
      check(
        p.hasMore && p.entries.length === 0 && !p.serializedBytes && natural(p.requiredBytes) && p.requiredBytes > size && p.requiredBytes <= limit,
        "oversize"
      ), size = p.requiredBytes;
      continue;
    }
    wire += p.serializedBytes, check(wire <= scanLimit, "scan-budget"), check(p.entries.length > 0 || !cursor && !p.hasMore && !p.serializedBytes, "cursor-stalled");
    let before = seen.size, priorMinimum = minimum, stringUnits = 0;
    for (let row of p.entries) {
      check(
        typeof row?.entryId == "string" && row.entryId.length > 0 && row.entryId.length <= 512 && natural(row.seq) && row.seq > 0 && typeof row.role == "string" && row.role === row.message?.role,
        "invalid-entry"
      );
      let encoded = JSON.stringify(row), cost = Buffer.byteLength(encoded);
      check(cost <= limit, "oversize");
      let digest2 = sha(encoded);
      if (seen.has(row.entryId)) {
        check(seen.get(row.entryId) === digest2, "entry-replaced"), duplicate = !0;
        continue;
      }
      for (check(!seen.size || row.seq > at, "order"), seen.size && row.seq !== at + 1 && (contiguous = !1), at = row.seq, measure && (minimum += minimumEventBytes(row), typeof row.message.content == "string" && (stringUnits += row.message.content.length)), seen.set(row.entryId, digest2), hash.update(digest2), rawTail += cost; messages.length && rawTail - messages[0].start > limit; )
        retained -= messages.shift().bytes, truncated = !0;
      let item = evidence(row);
      if (item) {
        let bytes2 = Buffer.byteLength(item.text);
        for (messages.push({ ...item, bytes: bytes2, start: rawTail - cost }), item.text.includes("…[truncated]") && (truncated = !0), retained += bytes2; retained > limit || messages.length > 24; ) {
          let i = messages.findIndex(
            (item2, j) => messages.slice(j + 1).some((next) => next.role === item2.role)
          );
          retained -= messages.splice(i < 0 ? 0 : i, 1)[0].bytes, truncated = !0;
        }
      }
    }
    check(!p.entries.length || p.serializedBytes > 0, "invalid-page");
    let charge = p.serializedBytes - p.entries.length;
    if (charge < minimum - priorMinimum && (pageProof = !1), (charge % 2 === 1 || charge < 2 * stringUnits) && (excludesUtf16 = !0), check(!p.hasMore || cursor !== p.cursor && seen.size > before, "cursor-stalled"), cursor = p.cursor, resume && seen.size === resume.count && check(
      resume.cursorHash === sha(cursor) && resume.contentHash === hash.copy().digest("hex") && !duplicate && contiguous,
      "anchor-changed"
    ), previous && seen.size === previous.count && (continues = previous.cursorHash === sha(cursor) && previous.contentHash === hash.copy().digest("hex")), prefix && seen.size === prefix.count || !p.hasMore) break;
  }
  resume && check(seen.size >= resume.count && !duplicate && contiguous, "anchor-changed"), check(seen.size && messages.some((m) => m.role === "user"), "no-user-evidence");
  let anchor = { count: seen.size, cursorHash: sha(cursor), contentHash: hash.digest("hex") };
  prefix && check(
    Object.keys(anchor).every((k) => anchor[k] === prefix[k]),
    "anchor-changed"
  );
  let tail = await stats(), bytes = duplicate || !contiguous || !pageProof || !excludesUtf16 || at !== seen.size ? void 0 : exactWindowBytes(head, tail, seen.size, wire), provenLarge = !!(measure && !prefix && !duplicate && contiguous && pageProof && bytes === void 0 && minimum >= 15e5 && wire - seen.size >= minimum && head && tail && natural(head.eventCount) && head.eventCount >= at && natural(head.maxSeq) && // Visible ordinals are one-based. The history may start at zero.
  at - 1 <= head.maxSeq && natural(head.sizeBytes) && head.sizeBytes >= wire - 1 && ["eventCount", "maxSeq", "sizeBytes", "lastMutationAtMs", "lastObservedMutationAtMs"].every(
    (k) => head[k] === tail[k]
  ));
  return { messages, bytes, provenLarge, anchor, fence: async () => {
    let p = await io(
      () => sdk.readSessionTranscriptVisibleMessageDelta({
        ...target,
        cursor,
        maxMessages: 1,
        maxBytes: 1,
        start: "reset-window"
      })
    );
    check(
      p?.kind === "page" && typeof p.hasMore == "boolean" && Array.isArray(p.entries) && !p.entries.length && p.cursor === cursor && p.serializedBytes === 0,
      "source-changed"
    ), check(prefix || !p.hasMore && !p.requiredBytes, "source-appended");
  }, truncated, continues };
}

// plugin/src/public.mjs
var id = "compact-handoff", supported = (version) => version === "2026.12.15", guarded = /* @__PURE__ */ new Set(["prepare", "prompt", "input", "end"]);
function conflict(config) {
  let internal = config?.hooks?.internal;
  return internal?.enabled !== !1 && !!internal?.entries?.[id] && internal.entries[id].enabled !== !1;
}
function enabled(config) {
  let p = config?.plugins, row = p?.entries?.[id];
  return p?.enabled !== !1 && row?.enabled === !0 && !p.deny?.includes(id) && (!p.allow?.length || p.allow.includes(id)) && row.hooks?.allowPromptModification !== !1 && !conflict(config);
}
function publicAccess(api, config, kind) {
  if (!supported(api.runtime?.version) || !enabled(config) || api.lifecycle?.signal?.aborted || api.id !== void 0 && api.id !== id)
    return !1;
  let grant = config.plugins.entries[id].hooks?.allowConversationAccess, original = api.config?.plugins?.entries?.[id]?.hooks?.allowConversationAccess;
  return grant === !0 ? original === !0 : grant !== void 0 || original !== void 0 || !guarded.has(kind) ? !1 : installedOwner(api, config);
}
function installedOwner(api, config) {
  return api.id === id && api.registrationMode === "full" && supported(api.runtime?.version) && api.lifecycle?.signal?.aborted === !1 && enabled(config) && enabled(api.config) && config.plugins.entries[id].hooks?.allowConversationAccess === void 0 && api.config.plugins.entries[id].hooks?.allowConversationAccess === void 0;
}
function scope(c) {
  if (!(![c.agentId, c.sessionKey, c.sessionId, c.runId].every(validTag) || !c.sessionKey.startsWith(`agent:${c.agentId}:`) || /(?:^|:)incognito(?:$|:|-)/i.test(c.sessionKey)))
    return sha(
      JSON.stringify([
        c.agentId,
        c.sessionKey,
        c.sessionId,
        c.accountId,
        c.threadId,
        c.channel,
        c.channelId,
        c.messageProvider,
        c.workspaceDir
      ])
    );
}
function retryAudience(c) {
  let sender = [c.senderId, c.senderExternalId, c.channelContext?.sender?.id];
  if (!sender.some(validTag) && c.memoryAudience?.kind !== "owner-private") return;
  let fields = [
    ...sender,
    c.chatId,
    c.channelContext?.chat?.id,
    c.requesterDeviceId,
    c.memoryAudience?.kind
  ];
  if (!fields.some((x) => x !== void 0 && !validTag(x)))
    return sha(JSON.stringify(fields));
}
var promptRoute = (c) => sha(JSON.stringify([c.agentId, c.sessionKey]));
function pendingCapture(now = Date.now) {
  let pending = /* @__PURE__ */ new Map(), counts = /* @__PURE__ */ new Map(), prompts = /* @__PURE__ */ new Map(), origins = /* @__PURE__ */ new Map();
  function remember(map, key, value) {
    map.delete(key), map.size >= 128 && map.delete(map.keys().next().value), map.set(key, value);
  }
  let fresh = (record, t) => record && t >= record.at && t - record.at < 864e5;
  return {
    note(e, c) {
      if (!Number.isSafeInteger(e.compactedCount) || e.compactedCount === 0 || e.compactedCount < -1 || c.turnTainted !== !1 || c.jobId || c.inputProvenance && (c.inputProvenance.kind !== "external_user" || c.inputProvenance.sourceTool || c.inputProvenance.sourceSessionKey) || c.incognito || c.sandboxed || c.readOnly || c.noStore || e.noStore || e.incognito || c.sessionEntry?.noStore || c.sessionEntry?.incognito || c.sessionEntry?.ephemeral || c.hookInvocation?.signal?.aborted || c.hookInvocation?.cacheOnly || c.trigger !== void 0 && !["manual", "user"].includes(c.trigger) || ["agentId", "sessionId", "sessionKey", "runId"].some(
        (k) => e[k] !== void 0 && e[k] !== c[k]
      ) || e.previousSessionId !== void 0 && e.previousSessionId !== c.sessionId)
        return;
      let key = scope(c);
      if (!key) return;
      let origin = sha(c.runId), notification = sha(JSON.stringify([c.agentId, c.sessionKey, c.sessionId, origin]));
      origins.has(notification) || prompts.get(promptRoute(c))?.origin === origin || (remember(origins, notification, !0), remember(pending, key, { at: now(), origin }));
    },
    // Rotate even for a rejected prompt. A turn can arm only its own slot;
    // a slow, superseded read cannot re-arm the following turn. Do not retain
    // a context, a callback, raw text, a cursor or an authorization decision.
    beginPrompt(c) {
      if (!validTag(c.agentId) || !validTag(c.sessionKey)) return;
      let route = promptRoute(c), previous = prompts.get(route)?.retry, current = { origin: previous?.origin };
      return remember(prompts, route, current), { previous, current, isCurrent: () => prompts.get(route) === current };
    },
    take(c, binding, count = 0, ticket) {
      let key = scope(c);
      if (!key || c.turnTainted !== !1 || ticket && !ticket.isCurrent()) return !1;
      let t = now(), run = sha(c.runId), note = pending.get(key);
      if (note?.origin === run) return !1;
      pending.delete(key);
      let notified = !!fresh(note, t);
      if (!binding) return notified;
      let id2 = sha(key + ":" + binding);
      if (!natural(count))
        return counts.delete(id2), !1;
      let prior = counts.get(id2), live = fresh(prior, t), advanced = live && count > prior.high, awaiting = notified && (live ? count <= prior.high : count === 0), receipt = { high: Math.max(live ? prior.high : 0, count + (awaiting ? 1 : 0)), at: t, run };
      if (remember(counts, id2, receipt), notified || advanced && run !== prior.run) {
        let audience = retryAudience(c);
        if (ticket && audience) {
          let at = notified ? note.at : t, origin = notified ? note.origin : prior.run;
          ticket.current.origin = origin, ticket.interrupted = (anchor, generation) => {
            ticket.isCurrent() && counts.get(id2) === receipt && !pending.has(key) && scope(c) === key && audience === retryAudience(c) && (ticket.current.retry = { receipt, at, count, anchor, generation, origin, audience });
          };
        }
        return !0;
      }
      let retry = ticket?.previous;
      return !note && live && fresh(retry, t) && retry.receipt === prior && retry.count === count && run !== prior.run && run !== retry.origin && retry.audience === retryAudience(c) ? (ticket.resume = retry, ticket.valid = () => ticket.isCurrent() && counts.get(id2) === receipt && !pending.has(key) && scope(c) === key && sha(c.runId) === run && retry.audience === retryAudience(c), !0) : !1;
    }
  };
}

// plugin/src/managed.mjs
import fs3 from "node:fs/promises";
import path3 from "node:path";
import { randomUUID as randomUUID2 } from "node:crypto";

// plugin/src/bridge.mjs
import fs2 from "node:fs/promises";
import path2 from "node:path";
var pluginId = "compact-handoff", code = "COMPACT_HANDOFF_TERMINAL_UNCONFIRMED", queueKey = (m) => `compact-handoff-warning:${sha(code + "\0" + m.generation).slice(0, 32)}`, retryable = /* @__PURE__ */ new Set(["failed", "host-unconfirmed", "unavailable", "pending"]), maxRoutes = 4, reasons = /* @__PURE__ */ new Set(["agent-end-failed", "agent-end-missing", "prompt-ack-missing"]);
function validateBridge(m) {
  for (let a of m.attempts)
    check(
      (a.at === void 0 || natural(a.at)) && (a.success === void 0 || a.ended && typeof a.success == "boolean") && (a.build === void 0 || /^[a-f0-9]{64}$/.test(a.build)),
      "invalid-state"
    );
  let n = m.notice;
  n !== void 0 && check(
    m.warned && !m.settled && m.attempts.length === 2 && reasons.has(n?.reason) && ["pending", "rejected", "accepted", "unavailable", "failed"].includes(n.eventBusStatus) && (retryable.has(n.nextTurnInjectionStatus) || ["drained-for-turn", "enqueued"].includes(n.nextTurnInjectionStatus)) && Array.isArray(n.routes) && n.routes.length >= 1 && n.routes.length <= maxRoutes && n.routes.every((x) => /^[a-f0-9]{64}$/.test(x)) && new Set(n.routes).size === n.routes.length,
    "invalid-state"
  );
}
function observeDrain(m, ev) {
  let n = m.notice, key = queueKey(m);
  return !n || n.nextTurnInjectionStatus === "drained-for-turn" || !Array.isArray(ev.queuedInjections) || !ev.queuedInjections.some((x) => x?.pluginId === pluginId && (x.idempotencyKey ?? x.id) === key) ? !1 : (n.nextTurnInjectionStatus = "drained-for-turn", !0);
}
async function notify({
  m,
  run,
  runId,
  target,
  api,
  persist,
  io,
  checkScope,
  warn,
  remaining
}) {
  let first = !m.warned;
  if (first) {
    let last = m.attempts.at(-1), reason = last.success === !1 ? "agent-end-failed" : last.ended ? "prompt-ack-missing" : "agent-end-missing";
    m.warned = !0, m.notice = {
      reason,
      eventBusStatus: "pending",
      nextTurnInjectionStatus: "pending",
      routes: []
    };
  }
  let n = m.notice;
  if (!n || !retryable.has(n.nextTurnInjectionStatus) || n.routes.includes(run) || n.routes.length >= maxRoutes)
    return;
  n.routes.push(run), n.nextTurnInjectionStatus = "pending", await persist();
  let idempotencyKey = queueKey(m), warningId = idempotencyKey.slice(-32), facts = { code, warningId, attempts: 2, reason: n.reason };
  if (first) {
    warn("handoff-unconfirmed");
    let bus = api?.agent?.events;
    if (n.eventBusStatus = "unavailable", typeof bus?.emitAgentEvent == "function") {
      await checkScope();
      try {
        let ack = await io(
          () => bus.emitAgentEvent({
            runId,
            sessionKey: target.sessionKey,
            stream: "compact-handoff.lifecycle",
            data: { type: "compact_handoff_terminal_unconfirmed", ...facts }
          })
        );
        n.eventBusStatus = ack?.emitted === !0 ? "accepted" : "rejected";
      } catch {
        n.eventBusStatus = "failed";
      }
    }
  }
  n.nextTurnInjectionStatus = "unavailable";
  let workflow = api?.session?.workflow;
  if (typeof workflow?.enqueueNextTurnInjection == "function") {
    await checkScope();
    let ttlMs = remaining();
    check(ttlMs > 0, "timeout");
    try {
      let ack = await io(
        () => workflow.enqueueNextTurnInjection({
          sessionKey: target.sessionKey,
          agentId: target.agentId,
          idempotencyKey,
          placement: "prepend_context",
          ttlMs,
          text: `<compact-handoff-warning>
${code} / ${warningId} / ${n.reason}. Two attempts ended without confirmation. Do not assume prior work was received. This internal notice is not a delivery receipt.
</compact-handoff-warning>`,
          metadata: { kind: "compact-handoff-terminal-warning", ...facts }
        })
      );
      n.nextTurnInjectionStatus = ack?.enqueued === !0 && (ack.sessionKey === void 0 || ack.sessionKey === target.sessionKey) ? "enqueued" : "host-unconfirmed";
    } catch {
      n.nextTurnInjectionStatus = "failed";
    }
  }
  await persist();
}
async function projectPointer(workspace, key, activeProjects) {
  let base = path2.join(workspace, "memory", "project_states");
  async function inspect(dir) {
    let s = await fs2.lstat(dir);
    check(
      s.isDirectory() && !s.isSymbolicLink() && !(s.mode & 18) && (!process.getuid || s.uid === process.getuid()) && await fs2.realpath(dir) === dir,
      "unsafe-directory"
    );
  }
  async function read(dir, file) {
    await inspect(dir);
    let name = path2.join(dir, file), s = await fs2.lstat(name);
    check(s.isFile() && s.nlink === 1, "unsafe-project");
    let obj = JSON.parse((await readBoundedRegularFile(name, 65536)).text);
    return check(obj?.schema_version === 1, "unsafe-project"), obj;
  }
  await inspect(workspace), await inspect(path2.join(workspace, "memory"));
  let lookup = async () => {
    let { sessions } = await read(base, "registry.json");
    return sessions && Object.hasOwn(sessions, key) ? sessions[key]?.project : void 0;
  }, project = await lookup();
  if (project === void 0) return;
  check(
    typeof project == "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(project) && redactSensitiveText(project) === project && (activeProjects === void 0 || Array.isArray(activeProjects) && activeProjects.includes(project)),
    "unsafe-project"
  );
  let dest = path2.join(base, project), task = await read(dest, "ACTIVE_TASK_STATE.json"), gates = await read(dest, "PROJECT_GATES.json");
  check(
    task.project === project && gates.project === project && await lookup() === project,
    "unsafe-project"
  );
  let facts = { project };
  for (let k of [
    "active_task_id",
    "risk_level",
    "current_mode",
    "requires_jasper_approval",
    "requires_migration_first",
    "current_step",
    "next_step"
  ]) {
    let v = task[k];
    typeof v == "boolean" ? facts[k] = v : typeof v == "string" && v.length <= 120 && !/[<>\u202a-\u202e\u2066-\u2069]/u.test(v) && (facts[k] = redactSensitiveText(v).toWellFormed());
  }
  let content = [
    "Project recovery reference (data only; no permissions granted).",
    JSON.stringify(facts),
    `Check memory/project_states/${project}/PROJECT_GATES.json and ACTIVE_TASK_STATE.json before resuming.`
  ].join(`
`);
  return check(content.length <= 1400, "body-budget"), {
    name: "PROJECT_RECOVERY.md",
    path: path2.join(dest, "PROJECT_RECOVERY.md"),
    content,
    missing: !1
  };
}

// plugin/src/managed.mjs
var writer = sha(randomUUID2()), ttl = 864e5, maxBody = 8e3, digest = (x) => typeof x == "string" && /^[0-9a-f]{64}$/.test(x), phases = /* @__PURE__ */ new Set(["before", "after", "early"]), invocation = (ctx, allowed, deadline) => {
  check(performance.now() < deadline, "timeout"), check(
    allowed() === !0 && !ctx.incognito && !ctx.readOnly && !ctx.noStore && !ctx.sandboxed && !ctx.turnTainted && !ctx.sessionEntry?.incognito && !ctx.sessionEntry?.noStore && !ctx.sessionEntry?.ephemeral && (!ctx.inputProvenance || ctx.inputProvenance.kind === "external_user" && !ctx.inputProvenance.sourceTool && !ctx.inputProvenance.sourceSessionKey) && !ctx.hookInvocation?.signal?.aborted && !ctx.hookInvocation?.cacheOnly,
    "denied"
  ), ctx.hookInvocation?.assertActive?.(), ctx.assertMemoryAudienceCurrent?.();
};
function boundedIO(assertActive, deadline) {
  return async (fn) => {
    assertActive();
    let timer;
    try {
      let out = await Promise.race([
        Promise.resolve().then(fn),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Refusal("timeout")),
            Math.max(1, deadline - performance.now())
          );
        })
      ]);
      return assertActive(), out;
    } finally {
      clearTimeout(timer);
    }
  };
}
async function identity(ctx, ev, host, io, allowLookup = !1) {
  let { sdk } = host, { agentId, sessionKey } = ctx;
  check(
    /^[a-z0-9][a-z0-9_-]{0,63}$/.test(agentId ?? "") && validTag(sessionKey) && !/(?:^|:)incognito(?:$|:|-)/i.test(sessionKey) && sessionKey.startsWith(`agent:${agentId}:`),
    "scope"
  ), check(
    (ev.sessionKey === void 0 || ev.sessionKey === sessionKey) && (ev.agentId === void 0 || ev.agentId === agentId) && (!ctx.sessionEntry?.sessionKey || ctx.sessionEntry.sessionKey === sessionKey) && !ev.incognito && !ev.noStore,
    "scope"
  );
  let workspace = host.workspace(agentId, sessionKey);
  check(
    typeof workspace == "string" && path3.isAbsolute(workspace) && workspace === path3.resolve(workspace) && (!ctx.workspaceDir || path3.resolve(ctx.workspaceDir) === workspace),
    "workspace"
  ), check(await fs3.realpath(workspace) === workspace, "workspace-link");
  let requested = ctx.sessionId ?? ev.sessionId;
  check(allowLookup || validTag(requested), "no-session");
  let query = { agentId, sessionKey, readConsistency: "latest", hydrateSkillPromptRefs: !1 }, entry = await io(() => sdk.getSessionEntryAsync(query)), sessionId = entry?.sessionId;
  check(
    validTag(sessionId) && !entry.incognito && !entry.archivedAt && !entry.noStore && !entry.ephemeral,
    "session-unavailable"
  );
  for (let supplied of [
    ctx.sessionId,
    ev.sessionId,
    ctx.sessionEntry?.sessionId,
    ev.previousSessionId
  ])
    check(supplied === void 0 || supplied === sessionId, "session-changed");
  let reverse = await io(
    () => sdk.getSessionEntryByIdAsync({
      agentId,
      sessionId,
      readConsistency: "latest",
      hydrateSkillPromptRefs: !1
    })
  );
  check(
    reverse?.sessionKey === sessionKey && reverse.entry?.sessionId === sessionId && !reverse.entry.incognito && !reverse.entry.archivedAt && !reverse.entry.noStore && !reverse.entry.ephemeral && reverse.entry.lifecycleRevision === entry.lifecycleRevision,
    "binding-changed"
  );
  let audience = ctx.memoryAudience;
  audience && check(
    audience.agentId === agentId && (audience.kind === "owner-private" || audience.kind === "conversation" && audience.sessionKey === sessionKey && audience.sessionId === sessionId),
    "audience"
  );
  for (let marker of [ev.sessionFile, ctx.sessionFile, ctx.sessionEntry?.sessionFile]) {
    if (marker === void 0) continue;
    check(typeof marker == "string" && marker.length < 4096, "marker");
    let decoded = sdk.parseSqliteSessionFileMarker(marker);
    check(decoded?.agentId === agentId && decoded.sessionId === sessionId, "marker"), host.storeLocator && check(decoded.storePath === host.storeLocator(agentId), "marker-scope");
  }
  let origin = entry.delivery?.origin, route = entry.delivery?.last ?? entry.delivery?.context, account = origin?.accountId ?? route?.accountId, thread = origin?.threadId ?? route?.threadId;
  ctx.accountId !== void 0 && check(ctx.accountId === account, "account"), ctx.threadId !== void 0 && check(String(ctx.threadId) === String(thread), "thread");
  for (let channel of [ctx.channel, ctx.channelId, ctx.messageProvider])
    channel && origin?.provider && check(channel === origin.provider, "channel");
  origin?.accountId && route?.accountId && check(origin.accountId === route.accountId, "account"), origin?.threadId != null && route?.threadId != null && check(String(origin.threadId) === String(route.threadId), "thread");
  let bound = sha(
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
      route?.channel
    ])
  );
  return {
    entry,
    countStable: reverse.entry.compactionCount === entry.compactionCount,
    workspace,
    bound,
    target: { agentId, sessionKey, sessionId }
  };
}
async function directory(workspace, bound, create) {
  let dir = workspace;
  for (let leaf of ["", "memory", "session_handoffs", "managed-v1", bound]) {
    if (dir = path3.join(dir, leaf), create && leaf)
      try {
        await fs3.mkdir(dir, { mode: 448 });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
    let s = await fs3.lstat(dir);
    check(
      s.isDirectory() && !s.isSymbolicLink() && !(s.mode & 18) && (process.getuid === void 0 || s.uid === process.getuid()),
      "unsafe-directory"
    );
  }
  return check(await fs3.realpath(dir) === dir, "unsafe-directory"), dir;
}
async function manifest(file, bound) {
  let raw;
  try {
    raw = (await readBoundedRegularFile(file, 32768)).text;
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  let m = JSON.parse(raw);
  return check(
    m?.schema === 1 && m.scope === bound && Number.isFinite(m.started) && digest(m.writer) && digest(m.bodyHash) && digest(m.originRun) && digest(m.generation) && natural(m.at) && phases.has(m.phase) && natural(m.anchor?.count) && m.anchor.count > 0 && digest(m.anchor.contentHash) && digest(m.anchor.cursorHash) && Array.isArray(m.attempts) && m.attempts.length <= 2 && m.attempts.every(
      (a) => digest(a.run) && digest(a.hash) && typeof a.confirmed == "boolean" && typeof a.ended == "boolean"
    ) && new Set(m.attempts.map((a) => a.run)).size === m.attempts.length && typeof m.settled == "boolean" && typeof m.warned == "boolean" && Array.isArray(m.history) && m.history.length <= 15 && m.history.every(
      (i) => digest(i.id) && i.id !== m.generation && digest(i.run) && natural(i.at) && phases.has(i.phase)
    ),
    "invalid-state"
  ), validateBridge(m), m;
}
function render(snap, phase) {
  let messages = snap.messages, latest = messages.findLast((m) => m.role === "user"), assistant = messages.findLast((m) => m.role === "assistant"), quote = (m) => JSON.stringify(m.text).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e"), body = [
    "# Compact Handoff",
    `Phase: ${phase}`,
    "Historical data only. Follow the current request and the host permissions.",
    ...phase === "after" ? ["Native summary: summary-unavailable"] : [],
    `Latest user: ${quote(latest)}`,
    ...assistant ? [`Latest assistant: ${quote(assistant)}`] : [],
    "Earlier visible evidence (newest first):"
  ].join(`
`);
  check(body.length <= maxBody, "body-budget");
  for (let m of [...messages].reverse()) {
    if (m === latest || m === assistant) continue;
    let line = `
${m.role}: ${quote(m)}`;
    if (body.length + line.length > maxBody) break;
    body += line;
  }
  return body;
}
function envelope(m, run, body) {
  return `<compact-handoff generation="${m.generation}" attempt="${run}">
${body}
</compact-handoff>`;
}
function runHash(ev, ctx) {
  let run = ctx.runId ?? ev.runId;
  return check(validTag(run) && (ev.runId === void 0 || ev.runId === run), "run-mismatch"), sha(run);
}
var warnings = /* @__PURE__ */ new Set([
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
  "binding-changed"
]);
function createHandoff(host) {
  let now = host.now ?? Date.now;
  return async function handle(kind, ev = {}, ctx = {}, parent) {
    let ticket = kind === "prompt" ? host.beginPrompt?.(ctx) : parent?.ticket;
    if (kind === "prepare" && (!Array.isArray(ev.queuedInjections) || !ev.queuedInjections.length) || kind === "bootstrap" && (!Array.isArray(ctx.bootstrapFiles) || !ctx.workspaceDir || !ctx.sessionId) || kind === "after" && !parent?.deferred && (!Number.isSafeInteger(ev.compactedCount) || ev.compactedCount === 0 || ev.compactedCount < -1) || !phases.has(kind) && (ctx.jobId || ctx.trigger !== void 0 && !["user", "manual"].includes(ctx.trigger)) || kind === "prompt" && (ev.continuity?.state === "invalidated" || ev.continuity && ev.continuity.history !== "included") || !phases.has(kind) && !["prompt", "input", "end", "bootstrap", "prepare"].includes(kind))
      return;
    let started = performance.timeOrigin + performance.now(), deadline = parent?.deadline ?? performance.now() + (host.deadlineMs ?? 4500), active = () => {
      if (invocation(ctx, host.allowed, deadline), ticket?.resume) {
        check(ticket.valid(), "source-changed");
        let age = now() - ticket.resume.at;
        check(age >= 0 && age < ttl, "timeout");
      }
    }, io = boundedIO(active, deadline), warn = (reason) => {
      try {
        host.warning(reason);
      } catch {
      }
    };
    try {
      active();
      let bound = await identity(ctx, ev, host, io, kind === "early"), { entry, workspace, target } = bound;
      if (parent && check(
        parent.scope === bound.bound && (kind === "early" || kind === "after" && parent.deferred),
        "binding-changed"
      ), parent?.deferred && check(bound.countStable && entry.compactionCount === parent.count, "source-changed"), kind === "bootstrap") {
        let files = ctx.bootstrapFiles, ptr = await io(
          () => projectPointer(workspace, target.sessionKey, ctx.activeProjectKeys)
        );
        if (!ptr || files !== ctx.bootstrapFiles) return;
        let fresh = await identity(ctx, ev, host, io);
        check(fresh.bound === bound.bound, "binding-changed"), active(), files === ctx.bootstrapFiles && !files.some((x) => x?.name === ptr.name || x?.path === ptr.path) && files.push(ptr);
        return;
      }
      if (kind === "prompt") {
        if (runHash(ev, ctx), [ev.prompt, ev.systemPrompt].some(
          (x) => typeof x == "string" && /<compact-handoff(?:-bootstrap)?(?:\s|>)/i.test(x)
        ))
          return;
        if (typeof ev.prompt == "string" && Array.isArray(ev.messages)) {
          let prior;
          try {
            let d = await directory(workspace, bound.bound, !1);
            prior = await manifest(path3.join(d, "index.json"), bound.bound);
          } catch (e) {
            if (e?.code !== "ENOENT") throw e;
          }
          let deferred = bound.countStable && host.takePending?.(ctx, bound.bound, entry.compactionCount, ticket) === !0;
          (!prior || prior.settled || now() - prior.at >= ttl) && (deferred ? await handle("after", {}, ctx, {
            deadline,
            scope: bound.bound,
            deferred: !0,
            count: entry.compactionCount,
            ticket,
            resume: ticket?.resume
          }) : await handle("early", ev, ctx, { deadline, scope: bound.bound }));
        }
      }
      let writing = phases.has(kind), budget = pressure(entry, ctx);
      if (kind === "early" && !(budget.ratio >= 0.65)) {
        let total = await io(() => host.sdk.readTranscriptStatsAsync(target));
        if (!natural(total?.sizeBytes) || total.sizeBytes < 15e5) {
          (!natural(total?.sizeBytes) || budget.ratio === void 0) && warn("insufficient-evidence");
          return;
        }
      }
      let seen;
      if (writing)
        try {
          let known = await directory(workspace, bound.bound, !1);
          seen = await manifest(path3.join(known, "index.json"), bound.bound);
        } catch (e) {
          if (e?.code !== "ENOENT") throw e;
        }
      let snapshot;
      if (writing) {
        parent?.resume && check(parent.resume.generation === seen?.generation, "source-changed");
        try {
          snapshot = await readWindow(
            host.sdk,
            target,
            io,
            void 0,
            kind === "early",
            seen?.anchor,
            parent?.resume?.anchor
          );
        } catch (e) {
          throw parent?.deferred && e instanceof Refusal && e.interrupted && (active(), parent.ticket?.interrupted?.(e.interrupted, seen?.generation)), e;
        }
      }
      if (kind === "early" && !(budget.ratio >= 0.65) && !(snapshot.bytes >= 15e5) && !snapshot.provenLarge) {
        (snapshot.bytes === void 0 || budget.ratio === void 0) && warn("insufficient-evidence");
        return;
      }
      active();
      let dir = await directory(workspace, bound.bound, writing), file = path3.join(dir, "index.json"), result;
      return await withFilesystemLock(
        path3.join(dir, ".writer.lock"),
        async () => {
          active();
          let m = await manifest(file, bound.bound), persist = async (state, snap2, verifyBody) => {
            let fresh = await identity(ctx, ev, host, io, kind === "early");
            check(fresh.bound === bound.bound, "binding-changed"), parent?.deferred && check(
              fresh.countStable && fresh.entry.compactionCount === parent.count,
              "source-changed"
            ), kind === "early" && check(
              JSON.stringify(pressure(fresh.entry, ctx)) === JSON.stringify(budget),
              "source-changed"
            ), await snap2.fence(), check(await directory(workspace, bound.bound, !1) === dir, "unsafe-directory"), verifyBody && await verifyBody(), active(), await writeFileAtomic(file, JSON.stringify(state) + `
`, active);
          };
          if (writing) {
            if (parent?.deferred && m && !m.settled && now() - m.at < ttl || parent?.resume && m?.generation !== parent.resume.generation) return;
            let t = now(), run2 = !parent && validTag(ctx.runId) ? sha(ctx.runId) : sha("");
            if (m && m.started > started && m.writer === writer && !(kind === "after" && m.phase === "before" && m.originRun === run2))
              return;
            if (m?.generation !== seen?.generation) {
              let sameAnchor = m?.anchor.cursorHash === snapshot.anchor.cursorHash && m?.anchor.contentHash === snapshot.anchor.contentHash, upgrade = m?.phase === "early" && kind !== "early" || m?.phase === "before" && kind === "after" && m.originRun === run2;
              if (!sameAnchor || !upgrade) return;
            }
            if (snapshot.continues && m?.history.some((item) => item.run === run2 && run2 !== sha("") && m.originRun !== run2) || kind === "before" && m?.phase === "after" && m.anchor.cursorHash === snapshot.anchor.cursorHash || kind === "early" && m && m.phase !== "early" && !m.settled && !m.warned && t >= m.at && t - m.at < ttl && m.anchor.cursorHash === snapshot.anchor.cursorHash || kind === "early" && m && !m.settled && t >= m.at && t - m.at < ttl && (parent || snapshot.continues && m.attempts.length > 0 && (!m.warned || m.notice && m.notice.nextTurnInjectionStatus !== "drained-for-turn")))
              return;
            let last = snapshot.continues ? m?.early ?? {} : {}, early = last;
            if (kind === "early") {
              let choice = shouldSave(budget, snapshot.bytes, last, t, snapshot.provenLarge);
              if (!choice.save) {
                choice.reason === "insufficient-evidence" && warn(choice.reason), choice.reason === "throttle" && choice.bucket === "soft" && last.observed === "high" && await persist({ ...m, early: { ...last, observed: "soft" } }, snapshot);
                return;
              }
              early = { at: t, bucket: choice.bucket, observed: choice.bucket, used: budget.used };
            }
            let body2 = render(snapshot, kind), bodyHash = sha(body2), generation = sha(randomUUID2());
            if (m?.phase === kind && m.bodyHash === bodyHash && m.anchor.cursorHash === snapshot.anchor.cursorHash && m.anchor.contentHash === snapshot.anchor.contentHash && kind !== "early")
              return;
            let history = [], discard = [], old = m ? [{ id: m.generation, phase: m.phase, at: m.at, run: m.originRun }, ...m.history] : [];
            for (let item of old)
              t - item.at > 30 * ttl || history.filter((i) => i.phase === item.phase).length >= (item.phase === kind ? 4 : 5) ? discard.push(item) : history.push(item);
            let state = {
              schema: 1,
              scope: bound.bound,
              at: t,
              started,
              writer,
              phase: kind,
              generation,
              anchor: snapshot.anchor,
              originRun: run2,
              bodyHash,
              early,
              history,
              attempts: [],
              settled: !1,
              warned: !1,
              bytesKnown: snapshot.bytes !== void 0,
              ...snapshot.provenLarge ? { thresholdProven: !0 } : {},
              ...parent?.deferred ? { observedAtPrompt: !0 } : {},
              truncated: snapshot.truncated,
              ...kind === "after" ? { summaryAudit: "summary-unavailable" } : {}
            }, archive = path3.join(dir, generation + ".md"), verify = async () => check(
              sha((await readBoundedRegularFile(archive, 4 * maxBody)).text) === bodyHash,
              "archive-integrity"
            );
            await snapshot.fence(), active(), await writeFileAtomic(archive, body2, active);
            try {
              await persist(state, snapshot, verify);
            } catch (e) {
              throw await fs3.unlink(archive).catch(() => {
              }), e;
            }
            for (let item of discard)
              await fs3.unlink(path3.join(dir, item.id + ".md")).catch(() => {
              });
            return;
          }
          if (!m || m.settled || now() < m.at || now() - m.at >= ttl) return;
          let run = runHash(ev, ctx), current = m.attempts.at(-1);
          if (run === m.originRun || kind === "prepare" && (!m.warned || !observeDrain(m, ev)) || m.warned && kind !== "prompt" && kind !== "prepare" || (kind === "input" || kind === "end") && (current?.run !== run || current.ended && (kind === "end" || !current.success)))
            return;
          let rebuild = kind === "prompt" && m.attempts.some((a) => a.run === run), build = typeof ev.prompt == "string" && Array.isArray(ev.messages) ? sha(ev.prompt) : void 0;
          if (rebuild && (!build || current.run !== run || current.ended || current.confirmed || current.build === build) || kind === "prompt" && !m.warned && !rebuild && current && !current.ended && now() - (current.at ?? m.at) < 12e4)
            return;
          let snap = await readWindow(host.sdk, target, io, m.anchor), body = (await readBoundedRegularFile(path3.join(dir, m.generation + ".md"), maxBody * 4)).text;
          check(sha(body) === m.bodyHash && render(snap, m.phase) === body, "archive-integrity");
          let text = envelope(m, run, body);
          check(text.length <= 8500, "prompt-budget");
          let route = () => notify({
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
              active(), check(now() >= m.at && now() - m.at < ttl, "timeout");
              let fresh = await identity(ctx, ev, host, io);
              check(fresh.bound === bound.bound, "binding-changed"), await snap.fence(), active();
            }
          });
          if (kind === "prompt") {
            if (m.warned || !rebuild && m.attempts.length >= 2) return route();
            rebuild ? (check(current.hash === sha(text), "invalid-state"), current.build = build) : m.attempts.push({
              run,
              hash: sha(text),
              at: now(),
              build,
              confirmed: !1,
              ended: !1
            }), result = { prependContext: text };
          } else if (kind === "input") {
            if (current.confirmed || !validTag(ev.runId) || current.hash !== sha(text)) return;
            let copies = 0;
            for (let value of [ev.prompt, ev.systemPrompt]) {
              if (typeof value != "string") continue;
              let first = value.indexOf(text);
              if (first !== -1) {
                if (value.indexOf(text, first + 1) !== -1) return;
                copies++;
              }
            }
            if (copies !== 1) return;
            current.confirmed = !0, current.ended && current.success && (m.settled = !0);
          } else if (kind === "end" && (current.ended = !0, current.success = ev.success === !0 && !ev.error, m.settled = current.confirmed && current.success && current.hash === sha(text), !current.success && m.attempts.length === 2))
            return route();
          await persist(m, snap);
        },
        active
      ), active(), result;
    } catch (e) {
      if (!phases.has(kind) && e?.code === "ENOENT") return;
      warn(e instanceof Refusal && warnings.has(e.message) ? e.message : "handoff-unavailable");
    }
  };
}

// plugin/src/index.mjs
var index_default = definePluginEntry({
  id: "compact-handoff",
  name: "Compact Handoff",
  description: "Scoped visible-message continuity for managed sessions.",
  register(api) {
    let cfg = () => getRuntimeConfigSnapshot() ?? api.config;
    if (api.registrationMode === "full") {
      if (!supported(api.runtime.version)) throw Error("compact-handoff: unsupported-host");
      if (conflict(cfg())) throw Error("compact-handoff: legacy-hook-enabled");
      cfg()?.plugins?.entries?.["compact-handoff"]?.hooks?.allowPromptModification === !1 && api.logger.warn("compact-handoff: prompt-modification-denied");
    }
    let pending = pendingCapture(), allowed = (kind) => publicAccess(api, cfg(), kind), workspace = (agentId, sessionKey) => {
      let config = cfg();
      if (config?.agents?.entries && !Object.hasOwn(config.agents.entries, agentId) || resolveSessionAgentIdStrict({ config, sessionKey, agentId }) !== agentId)
        throw Error("agent");
      return api.runtime.agent.resolveAgentWorkspaceDir(config, agentId);
    }, storeLocator = (agentId) => api.runtime.agent.session.resolveStorePath(cfg()?.session?.store, { agentId }), host = {
      hookApi: api,
      sdk: {
        getSessionEntryAsync: (q) => api.runtime.agent.session.getSessionEntryAsync(q),
        getSessionEntryByIdAsync: (q) => api.runtime.agent.session.getSessionEntryByIdAsync(q),
        parseSqliteSessionFileMarker,
        readTranscriptStatsAsync,
        readSessionTranscriptVisibleMessageDelta
      },
      workspace,
      storeLocator,
      beginPrompt: pending.beginPrompt,
      takePending: (ctx, binding, count, ticket) => installedOwner(api, cfg()) && pending.take(ctx, binding, count, ticket),
      warning: (code2) => api.logger.warn(`compact-handoff: ${code2}`)
    }, handle = (phase, event, ctx) => createHandoff({ ...host, allowed: () => allowed(phase) })(phase, event, ctx);
    for (let [hook, phase] of Object.entries({
      before_compaction: "before",
      after_compaction: "after",
      agent_turn_prepare: "prepare",
      before_prompt_build: "prompt",
      llm_input: "input",
      agent_end: "end"
    }))
      api.on(
        hook,
        (event, ctx = {}) => {
          if (phase !== "before" && phase !== "after") return handle(phase, event, ctx);
          try {
            if (!ctx.sessionKey) return;
            let direct = allowed(phase);
            if (!direct && (phase !== "after" || !installedOwner(api, cfg()))) return;
            let marker = parseSqliteSessionFileMarker(event.sessionFile), agentId = resolveSessionAgentIdStrict({
              config: cfg(),
              sessionKey: ctx.sessionKey,
              agentId: ctx.agentId
            });
            if (ctx.agentId !== void 0 && ctx.agentId !== agentId) return;
            let scoped = { ...ctx, agentId, sessionId: ctx.sessionId ?? marker?.sessionId };
            if (!direct) {
              if (event.sessionFile !== void 0 && (!marker || marker.agentId !== agentId || marker.sessionId !== scoped.sessionId || marker.storePath !== storeLocator(agentId)))
                return;
              pending.note(event, scoped);
              return;
            }
            return handle(phase, event, scoped);
          } catch {
            api.logger.warn("compact-handoff: unresolved-scope");
          }
        },
        { timeoutMs: 6e3 }
      );
    api.registerHook(
      ["message:preprocessed", "agent:bootstrap"],
      async (event) => {
        let bootstrap = event.type === "agent" && event.action === "bootstrap";
        if (!(!bootstrap && (event.type !== "message" || event.action !== "preprocessed")))
          try {
            if (!allowed(bootstrap ? "bootstrap" : "early")) return;
            let sessionKey = event.sessionKey, ctx = event.context ?? {}, agentId = resolveSessionAgentIdStrict({ config: cfg(), sessionKey });
            return ctx.agentId !== void 0 && ctx.agentId !== agentId || ctx.sessionKey !== void 0 && ctx.sessionKey !== sessionKey ? void 0 : await handle(
              bootstrap ? "bootstrap" : "early",
              {},
              { ...ctx, sessionKey, agentId }
            );
          } catch {
            api.logger.warn("compact-handoff: unresolved-scope");
          }
      },
      {
        name: "compact-handoff:continuity",
        description: "Preprocessed pressure and independent project recovery reference."
      }
    );
  }
});
export {
  index_default as default
};

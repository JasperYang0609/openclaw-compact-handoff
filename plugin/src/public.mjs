import { sha, natural, validTag } from "./snapshot.mjs";

const id = "compact-handoff";
// This table is a tested contract, not a version-number guess. Expand only
// alongside a host-loader, policy, transcript and restoration test for that host.
export const supported = (version) => version === "2026.12.15";
const guarded = new Set(["prepare", "prompt", "input", "end"]);
export function conflict(config) {
  const internal = config?.hooks?.internal;
  return (
    internal?.enabled !== false &&
    !!internal?.entries?.[id] &&
    internal.entries[id].enabled !== false
  );
}
function enabled(config) {
  const p = config?.plugins,
    row = p?.entries?.[id];
  return (
    p?.enabled !== false &&
    row?.enabled === true &&
    !p.deny?.includes(id) &&
    (!p.allow?.length || p.allow.includes(id)) &&
    row.hooks?.allowPromptModification !== false &&
    !conflict(config)
  );
}
// The dispatcher, not the payload, grants access. The caller selects `kind`
// in its registration closure. Only these four hooks have a conversation gate
// in the audited host. Never transfer the result to another callback.
export function publicAccess(api, config, kind) {
  if (
    !supported(api.runtime?.version) ||
    !enabled(config) ||
    api.lifecycle?.signal?.aborted ||
    (api.id !== undefined && api.id !== id)
  )
    return false;
  const grant = config.plugins.entries[id].hooks?.allowConversationAccess;
  const original = api.config?.plugins?.entries?.[id]?.hooks?.allowConversationAccess;
  if (grant === true) return original === true;
  if (grant !== undefined || original !== undefined || !guarded.has(kind)) return false;
  return installedOwner(api, config);
}
// Eligibility for an in-memory hint only. Never authorizes a transcript read.
export function installedOwner(api, config) {
  return (
    api.id === id &&
    api.registrationMode === "full" &&
    supported(api.runtime?.version) &&
    api.lifecycle?.signal?.aborted === false &&
    enabled(config) &&
    enabled(api.config) &&
    config.plugins.entries[id].hooks?.allowConversationAccess === undefined &&
    api.config.plugins.entries[id].hooks?.allowConversationAccess === undefined
  );
}
// Hosts do not gate compaction callbacks like prompt callbacks. With install
// consent only, keep a single short-lived wake-up per scope, never a grant or
// a transcript. At prompt time rebind and read ONLY what is still visible.
function scope(c) {
  if (
    ![c.agentId, c.sessionKey, c.sessionId, c.runId].every(validTag) ||
    !c.sessionKey.startsWith(`agent:${c.agentId}:`) ||
    /(?:^|:)incognito(?:$|:|-)/i.test(c.sessionKey)
  )
    return;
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
      c.workspaceDir,
    ]),
  );
}
export function pendingCapture(now = Date.now) {
  const pending = new Map(),
    counts = new Map();
  function remember(map, key, value) {
    map.delete(key);
    if (map.size >= 128) map.delete(map.keys().next().value);
    map.set(key, value);
  }
  const fresh = (record, t) => record && t >= record.at && t - record.at < 86400000;
  return {
    note(e, c) {
      if (
        !Number.isSafeInteger(e.compactedCount) ||
        e.compactedCount === 0 ||
        e.compactedCount < -1 ||
        c.turnTainted !== false ||
        c.jobId ||
        (c.inputProvenance &&
          (c.inputProvenance.kind !== "external_user" ||
            c.inputProvenance.sourceTool ||
            c.inputProvenance.sourceSessionKey)) ||
        c.incognito ||
        c.sandboxed ||
        c.readOnly ||
        c.noStore ||
        e.noStore ||
        e.incognito ||
        c.sessionEntry?.noStore ||
        c.sessionEntry?.incognito ||
        c.sessionEntry?.ephemeral ||
        c.hookInvocation?.signal?.aborted ||
        c.hookInvocation?.cacheOnly ||
        (c.trigger !== undefined && !["manual", "user"].includes(c.trigger))
      )
        return;
      if (
        ["agentId", "sessionId", "sessionKey", "runId"].some(
          (k) => e[k] !== undefined && e[k] !== c[k],
        ) ||
        (e.previousSessionId !== undefined && e.previousSessionId !== c.sessionId)
      )
        return;
      const key = scope(c);
      if (!key) return;
      remember(pending, key, { at: now(), origin: sha(c.runId) });
    },
    take(c, binding, count = 0) {
      const key = scope(c);
      if (!key || c.turnTainted !== false) return false;
      const t = now(),
        run = sha(c.runId),
        note = pending.get(key);
      if (note?.origin === run) return false;
      pending.delete(key);
      const notified = !!fresh(note, t);
      if (!binding) return notified;
      // Only called after a gated prompt's current forward and reverse lookups.
      // The host starts absent compactionCount at zero. A rise is a reason
      // to re-read *current* evidence, not proof of a summary or succession.
      const id = sha(key + ":" + binding);
      if (!natural(count)) {
        counts.delete(id);
        return false;
      }
      const prior = counts.get(id),
        live = fresh(prior, t);
      const advanced = live && count > prior.high;
      // A notification can beat its accounting commit. Consume that later
      // increment conservatively instead of issuing another generation.
      const awaiting = notified && (live ? count <= prior.high : count === 0);
      const high = Math.max(live ? prior.high : 0, count + (awaiting ? 1 : 0));
      remember(counts, id, { high, at: t, run });
      return notified || !!(advanced && run !== prior.run);
    },
  };
}

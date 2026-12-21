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
// Re-enter only with the same host-supplied audience. An unidentified
// participant in a shared conversation must not inherit a retry.
function retryAudience(c) {
  const sender = [c.senderId, c.senderExternalId, c.channelContext?.sender?.id];
  if (!sender.some(validTag) && c.memoryAudience?.kind !== "owner-private") return;
  const fields = [
    ...sender,
    c.chatId,
    c.channelContext?.chat?.id,
    c.requesterDeviceId,
    c.memoryAudience?.kind,
  ];
  if (fields.some((x) => x !== undefined && !validTag(x))) return;
  return sha(JSON.stringify(fields));
}
const promptRoute = (c) => sha(JSON.stringify([c.agentId, c.sessionKey]));
export function pendingCapture(now = Date.now) {
  const pending = new Map(),
    counts = new Map(),
    prompts = new Map(),
    origins = new Map();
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
      const origin = sha(c.runId);
      const notification = sha(JSON.stringify([c.agentId, c.sessionKey, c.sessionId, origin]));
      // Never refresh the original TTL or treat the same emitter run as
      // a second compaction. Keep a bounded digest-only replay cache.
      // The live turn pins its own emitter independently of FIFO eviction.
      // A duplicate during a paused read or its retry is never a fresh hint.
      if (origins.has(notification) || prompts.get(promptRoute(c))?.origin === origin) return;
      remember(origins, notification, true);
      remember(pending, key, { at: now(), origin });
    },
    // Rotate even for a rejected prompt. A turn can arm only its own slot;
    // a slow, superseded read cannot re-arm the following turn. Do not retain
    // a context, a callback, raw text, a cursor or an authorization decision.
    beginPrompt(c) {
      if (!validTag(c.agentId) || !validTag(c.sessionKey)) return;
      const route = promptRoute(c);
      const previous = prompts.get(route)?.retry;
      const current = { origin: previous?.origin };
      remember(prompts, route, current);
      return { previous, current, isCurrent: () => prompts.get(route) === current };
    },
    take(c, binding, count = 0, ticket) {
      const key = scope(c);
      if (!key || c.turnTainted !== false || (ticket && !ticket.isCurrent())) return false;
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
      const receipt = { high, at: t, run };
      remember(counts, id, receipt);
      if (notified || (advanced && run !== prior.run)) {
        const audience = retryAudience(c);
        if (ticket && audience) {
          const at = notified ? note.at : t;
          const origin = notified ? note.origin : prior.run;
          ticket.current.origin = origin;
          ticket.interrupted = (anchor, generation) => {
            if (
              ticket.isCurrent() &&
              counts.get(id) === receipt &&
              !pending.has(key) &&
              scope(c) === key &&
              audience === retryAudience(c)
            )
              ticket.current.retry = { receipt, at, count, anchor, generation, origin, audience };
          };
        }
        return true;
      }
      // Object identity pins both scope and forward/reverse binding. No
      // fresh counter signal, no extending the origin's TTL, no second arm.
      const retry = ticket?.previous;
      if (
        !note &&
        live &&
        fresh(retry, t) &&
        retry.receipt === prior &&
        retry.count === count &&
        run !== prior.run &&
        run !== retry.origin &&
        retry.audience === retryAudience(c)
      ) {
        ticket.resume = retry;
        ticket.valid = () =>
          ticket.isCurrent() &&
          counts.get(id) === receipt &&
          !pending.has(key) &&
          scope(c) === key &&
          sha(c.runId) === run &&
          retry.audience === retryAudience(c);
        return true;
      }
      return false;
    },
  };
}

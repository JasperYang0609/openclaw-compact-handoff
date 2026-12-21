import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { resolveSessionAgentIdStrict } from "openclaw/plugin-sdk/agent-scope-runtime";
import { getRuntimeConfigSnapshot } from "openclaw/plugin-sdk/runtime-config-snapshot";
import {
  parseSqliteSessionFileMarker,
  readTranscriptStatsAsync,
} from "openclaw/plugin-sdk/session-store-runtime";
import { readSessionTranscriptVisibleMessageDelta } from "openclaw/plugin-sdk/context-engine-transcript-runtime";
import { publicAccess, supported, pendingCapture, installedOwner, conflict } from "./public.mjs";
import { createHandoff } from "./managed.mjs";

export default definePluginEntry({
  id: "compact-handoff",
  name: "Compact Handoff",
  description: "Scoped visible-message continuity for managed sessions.",
  register(api) {
    const cfg = () => getRuntimeConfigSnapshot() ?? api.config;
    if (api.registrationMode === "full") {
      if (!supported(api.runtime.version)) throw Error("compact-handoff: unsupported-host");
      if (conflict(cfg())) throw Error("compact-handoff: legacy-hook-enabled");
      if (cfg()?.plugins?.entries?.["compact-handoff"]?.hooks?.allowPromptModification === false)
        api.logger.warn("compact-handoff: prompt-modification-denied");
    }
    const pending = pendingCapture();
    const allowed = (kind) => publicAccess(api, cfg(), kind);
    const workspace = (agentId, sessionKey) => {
      const config = cfg();
      if (
        (config?.agents?.entries && !Object.hasOwn(config.agents.entries, agentId)) ||
        resolveSessionAgentIdStrict({ config, sessionKey, agentId }) !== agentId
      )
        throw Error("agent");
      return api.runtime.agent.resolveAgentWorkspaceDir(config, agentId);
    };
    // Managed getters reject calls that outlive their plugin owner. Compare
    // markers to the host's configured locator, but do not open or select it.
    const storeLocator = (agentId) =>
      api.runtime.agent.session.resolveStorePath(cfg()?.session?.store, { agentId });
    const host = {
      hookApi: api,
      sdk: {
        getSessionEntryAsync: (q) => api.runtime.agent.session.getSessionEntryAsync(q),
        getSessionEntryByIdAsync: (q) => api.runtime.agent.session.getSessionEntryByIdAsync(q),
        parseSqliteSessionFileMarker,
        readTranscriptStatsAsync,
        readSessionTranscriptVisibleMessageDelta,
      },
      workspace,
      storeLocator,
      beginPrompt: pending.beginPrompt,
      takePending: (ctx, binding, count, ticket) =>
        installedOwner(api, cfg()) && pending.take(ctx, binding, count, ticket),
      warning: (code) => api.logger.warn(`compact-handoff: ${code}`),
    };
    // The authorizer captures the registration phase, never an event-provided
    // field. Only the active lifetime of an admitted callback can use it.
    const handle = (phase, event, ctx) =>
      createHandoff({ ...host, allowed: () => allowed(phase) })(phase, event, ctx);
    for (const [hook, phase] of Object.entries({
      before_compaction: "before",
      after_compaction: "after",
      agent_turn_prepare: "prepare",
      before_prompt_build: "prompt",
      llm_input: "input",
      agent_end: "end",
    })) {
      api.on(
        hook,
        (event, ctx = {}) => {
          if (phase !== "before" && phase !== "after") return handle(phase, event, ctx);
          // Some best-effort compaction emitters only supply a session key.
          // A host marker can assert the missing ID, never select a file.
          try {
            if (!ctx.sessionKey) return;
            const direct = allowed(phase);
            if (!direct && (phase !== "after" || !installedOwner(api, cfg()))) return;
            const marker = parseSqliteSessionFileMarker(event.sessionFile);
            const agentId = resolveSessionAgentIdStrict({
              config: cfg(),
              sessionKey: ctx.sessionKey,
              agentId: ctx.agentId,
            });
            if (ctx.agentId !== undefined && ctx.agentId !== agentId) return;
            const scoped = { ...ctx, agentId, sessionId: ctx.sessionId ?? marker?.sessionId };
            if (!direct) {
              if (
                event.sessionFile !== undefined &&
                (!marker ||
                  marker.agentId !== agentId ||
                  marker.sessionId !== scoped.sessionId ||
                  marker.storePath !== storeLocator(agentId))
              )
                return;
              pending.note(event, scoped);
              return;
            }
            return handle(phase, event, scoped);
          } catch {
            api.logger.warn("compact-handoff: unresolved-scope");
          }
        },
        { timeoutMs: 6000 },
      );
    }
    api.registerHook(
      ["message:preprocessed", "agent:bootstrap"],
      async (event) => {
        const bootstrap = event.type === "agent" && event.action === "bootstrap";
        if (!bootstrap && (event.type !== "message" || event.action !== "preprocessed")) return;
        try {
          if (!allowed(bootstrap ? "bootstrap" : "early")) return;
          const sessionKey = event.sessionKey,
            ctx = event.context ?? {};
          const agentId = resolveSessionAgentIdStrict({ config: cfg(), sessionKey });
          if (ctx.agentId !== undefined && ctx.agentId !== agentId) return;
          if (ctx.sessionKey !== undefined && ctx.sessionKey !== sessionKey) return;
          return await handle(
            bootstrap ? "bootstrap" : "early",
            {},
            { ...ctx, sessionKey, agentId },
          );
        } catch {
          api.logger.warn("compact-handoff: unresolved-scope");
        }
      },
      {
        name: "compact-handoff:continuity",
        description: "Preprocessed pressure and independent project recovery reference.",
      },
    );
  },
});

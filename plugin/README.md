# Compact Handoff — managed extension, release candidate

**Review only. Not a production update.** This is a separate package for isolated testing with OpenClaw 2026.12.15, not the root legacy hook pack. Do not co-enable another compact-handoff implementation or install this over a downstream fork. No model calls, native compaction changes, or channel delivery. Node 24.22.3 is the tested development runtime.

It requests conversation read access. For defense in depth it also requires an explicit host grant `plugins.entries.compact-handoff.hooks.allowConversationAccess: true` and prompt modification not denied. It does not select a context engine, read databases or fall back to transcript files. Only scoped, revalidated evidence can be used. Output is local, redacted historical text, not instructions. Keep the workspace private. Snapshots have a one-day injection lifetime, independent of disk retention. Disabling the extension stops new attempts, not native compaction. Keep historical data during rollback.

The host may not expose exact reset-window bytes, an auditable native summary, or the required run identity. In those cases the corresponding feature is unavailable. Synthetic hook calls are not real native compactions. See the source repository's SQLite validation report for coverage, installation boundaries and rollback.

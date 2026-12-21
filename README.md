# OpenClaw Compact Handoff

> **此分支為本機 0.3.0-rc.4 驗收候選，未發布。** 本分支的套件指紋僅供本機驗證；以下安裝方式仍指向先前的公開 RC.3，不包含這次修復。

**公版測試版 0.3.0-rc.3｜限 OpenClaw 2026.12.15 的隔離測試環境。** 不必自己編譯、改原始碼或手填權限。請先確認沒有舊版或客製版，檢查來源與讀取對話的要求，再由官方安裝器互動確認。不要裝到正式環境。這個原始碼分支的根目錄仍是舊 hook，**不是**公版安裝包。

```sh
openclaw plugins install git:github.com/JasperYang0609/openclaw-compact-handoff@0802f0c6ac50caf816615a694a5f4d697aea7cd2
```

[繁中安裝與回退說明](INSTALL.md) · [五檔安裝成品](https://github.com/JasperYang0609/openclaw-compact-handoff/tree/0802f0c6ac50caf816615a694a5f4d697aea7cd2) · [驗收與尚未通過的項目](SQLITE_VALIDATION.md)

## Managed preview — not a stable upgrade

Use the command above **only** in a fresh, disposable profile with synthetic conversations and no existing hook, fork or managed copy. Review the pinned Git source and conversation-read request. Do not force replacement or change permissions to get past a refusal. Installing this source branch or the repository root selects the wrong package. The stable tag is still the older four-event hook, not a SQLite upgrade.

One upstream extension uses the host's current, scoped transcript. A permitted prompt can capture early evidence or recover currently visible history after a compaction signal. It never opens an old JSONL file, changes the compaction threshold, calls a model or installs a context engine. Same-session injection requires fresh binding and visible-prefix checks. One complete envelope in model input plus successful end of the same run confirms handoff; not delivery or comprehension. Local redacted files are still sensitive plaintext.

Not certified: all reset-window sizes, native summary/commit audit, cross-ID continuity, live built-in or Codex compaction, other host versions, or upgrades of third-party forks. Read the [package notes](plugin/README.md) and [security review](SECURITY_DELTA_SQLITE.md). [Local candidate fingerprints](plugin/preview.json) are checked by the rebuild test; they are not the [RC.3 fingerprints](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/3bbda3e2870dffc4bdbd0e5f3f2bea78e179296d/plugin/preview.json). The real host gate is separate.

## Legacy reference — not the managed preview

<details>
<summary>Historical root hook instructions and limitations (not for rc.3)</summary>

[![CI](https://github.com/JasperYang0609/openclaw-compact-handoff/actions/workflows/ci.yml/badge.svg)](https://github.com/JasperYang0609/openclaw-compact-handoff/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A provider-independent OpenClaw hook pack that protects session continuity before and after context compaction.

It works with any LLM connected through OpenClaw because it runs locally in the OpenClaw hook lifecycle and does not call a model or external API itself.

## What it is—and is not

**Compact Handoff adds a safety layer around OpenClaw's native compaction:**

- prepares a bounded handoff before context pressure becomes critical;
- saves session-scoped snapshots immediately before and after compaction;
- audits the persisted native compaction summary without copying it into logs;
- restores only the matching session's handoff at the next bootstrap;
- prevents cross-session leakage and redacts common credential formats;
- keeps local recovery metadata bounded and uses atomic, serialized writes.

It **does not replace OpenClaw's native summarizer** and it does not decide when native compaction runs. It improves continuity, recoverability, isolation, and auditability around that process.

For a working native chat that fails to compact on a separately configured summary provider, see the [optional OpenClaw 2026.12.3 host repair](host-patches/README.md). Installing or updating the hook alone does not apply this core patch.

## Stable install

OpenClaw `2026.6.11` routes direct `git:` sources through its extension-plugin installer, which rejects a hook-only package. Clone the pinned release first, then install that local path:

```bash
git clone --branch v0.2.0 --depth 1 https://github.com/JasperYang0609/openclaw-compact-handoff.git
openclaw plugins install ./openclaw-compact-handoff
openclaw hooks enable compact-handoff
openclaw gateway restart
openclaw hooks info compact-handoff
```

The final command must show:

```text
compact-handoff ✓ Ready
```

Then run:

```bash
openclaw hooks check
openclaw gateway health
```

For prerequisites, upgrades, rollback, troubleshooting, and a clean-room verification procedure, see [INSTALL.md](INSTALL.md).

## Give this to any AI assistant

Ask an OpenClaw-connected assistant:

> Install OpenClaw Compact Handoff v0.2.0 from https://github.com/JasperYang0609/openclaw-compact-handoff. Read and follow AGENTS.md exactly. Do not change my compaction settings without asking. Verify the hook is Ready and the Gateway is healthy; do not claim success from file copying alone.

Machine-oriented instructions are in:

- [AGENTS.md](AGENTS.md) — deterministic install/verify/rollback procedure for coding agents and LLMs;
- [llms.txt](llms.txt) — compact project and command summary;
- [INSTALL.md](INSTALL.md) — complete human-readable guide.

Maintainers should accumulate a reviewable change and run `npm run check:push` before pushing. Non-main branches use the focused Ubuntu Branch Check; pull requests and `main` retain the full Ubuntu/macOS CI matrix. Open PRs suppress duplicate branch tests, superseded runs are cancelled, and genuine failure notifications remain enabled.

## Compatibility

- **LLM/provider:** independent of provider and model; the hook does not call an LLM.
- **OpenClaw:** runtime-verified on OpenClaw `2026.6.11`; the required internal hook events were also statically present in `2026.7.1`.
- **Node.js:** Node 22 or a newer version supported by the installed OpenClaw release.
- **OS:** verified on macOS; CI runs the deterministic suite on macOS and Linux.

OpenClaw's internal hook API can change. After every OpenClaw upgrade, run the verification steps again before relying on the handoff.

## Trigger behavior

There are two separate trigger layers:

1. **Early handoff:** this pack writes a safety handoff when persisted context reaches 65% of the reported context window or the active transcript reaches 1.5 MB. This does not compact the session.
2. **Native compaction:** OpenClaw decides when to compact according to its active model, context budget, reserve settings, transcript size, provider behavior, and manual `/compact` requests. This pack listens to the before/after events; it does not override that decision.

Early snapshots are throttled per session. They use a five-minute hard floor and bounded refresh rules so a high-pressure session does not write on every message.

## Data handling

All operational state stays in the active OpenClaw workspace under:

```text
memory/session_handoffs/
```

The hook:

- performs no network requests;
- calls no LLM;
- never reads a global "latest" handoff;
- scopes every handoff to the authoritative OpenClaw session identity;
- redacts common authorization headers, cookies, private keys, JWTs, GitHub/Slack token forms, query secrets, and long-secret patterns;
- caps the rendered handoff at 8,000 characters and total custom bootstrap content at 10,000 characters;
- expires uninjected generations after 24 hours and bounds archive retention.

Redaction is defense in depth, not permission to paste secrets into chat. Avoid putting credentials in transcripts.

## Files written

The hook may create these local files:

```text
memory/session_handoffs/session_<sessionStorageId>.MEMORY.md
memory/session_handoffs/session_<sessionStorageId>.state.json
memory/session_handoffs/index.json
memory/session_handoffs/<timestamp>_<phase>_<sessionStorageId>@<uuid>.md
```

Temporary lock, pending, and bounded corrupt-quarantine artifacts can appear during atomic recovery paths. See [INSTALL.md](INSTALL.md) for operational details.

## Recommended OpenClaw settings

The hook works without changing compaction settings. Installation must not silently modify a customer's model, provider, context window, compaction thresholds, memory, channels, or schedules.

A separately approved safeguard configuration can improve the surrounding OpenClaw behavior, but it must be evaluated for the customer's active models. See [INSTALL.md](INSTALL.md#optional-compaction-settings) for the example used during validation.

## Test from source

```bash
git clone --branch v0.2.0 --depth 1 https://github.com/JasperYang0609/openclaw-compact-handoff.git
cd openclaw-compact-handoff
npm test
npm run postrun:check
npm pack --dry-run
```

The suite exercises session isolation, provenance filtering, one-shot lifecycle behavior, compaction-summary audit, concurrency, lock recovery, symlink/path defenses, bounded reads/writes, archive retention, Unicode boundaries, redaction, and temporary-tree cleanup.

## Safe rollback

To stop execution without deleting recovery files:

```bash
openclaw hooks disable compact-handoff
openclaw gateway restart
openclaw hooks info compact-handoff
```

The installed pack may remain on disk, but a disabled hook does not run. Do not manually edit OpenClaw's global bundled `dist` files. See [INSTALL.md](INSTALL.md#rollback-and-removal) before deleting package files or local handoff data.

## Release notes

See [CHANGELOG.md](CHANGELOG.md).

## License

MIT — see [LICENSE](LICENSE).

## Canonical session storage compatibility

When an agent has a canonical SQLite store, the hook uses the public
`session-store-runtime` and `session-transcript-runtime` SDK capabilities. It
never treats a SQLite locator as a transcript or falls back to a stale JSON
migration sidecar. Missing SDK capabilities, changed bindings, unsafe paths,
non-linear branches, stalled cursors and exhausted read budgets fail closed.
Legacy JSONL-only agents retain the existing authoritative-store checks.
Canonical reads are bounded to 16 pages, 32 MiB scanned and five seconds; the
retained tail remains at most 2 MiB. Bootstrap requires the same session and
canonical cursor digest. This source sync does not install or activate a hook.

</details>

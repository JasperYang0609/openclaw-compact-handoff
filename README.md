# OpenClaw Compact Handoff · v0.3.0

在長對話中，讓助理從同一會話**仍可見的文字**接續決策、限制與下一步。這是輔助交接，不是備份，也不會取代原生壓縮。

**只支援官方 OpenClaw 2026.12.15 全新安裝。** 2026.12.16 及其他版本不支援，請勿為此降版。若已有同名 hook、外掛、預覽版或客製版，請勿覆蓋或並用。

> **主分支（尚未發行）**：新版外掛與舊版 hook 都只在 Context 使用率達 65% 時才可能提前保存。用量未知時不會改用 Transcript 大小觸發。容量仍可顯示；原生壓縮前後的交接與恢復不受此門檻限制。下方固定版本 v0.3.0 不含這項變更。

## 安裝

先查 `openclaw plugins list` 與 `openclaw hooks list`，確認沒有同名項目。以下指令會先比對版本，再安裝作者預先建好的五個檔案；不用編譯或改設定。在互動式終端機審閱來源及「讀取對話」要求。可拒絕；若要求覆蓋或額外權限，請取消。不要貼出完整檢查結果，內含本機資訊。

```sh
case "$(openclaw --version)" in
  'OpenClaw 2026.12.15'|'OpenClaw 2026.12.15 ('*')')
    openclaw plugins install git:github.com/JasperYang0609/openclaw-compact-handoff@f71f984a7410eb5312c3728ab6dd6fb4d6c6dbdc &&
      openclaw plugins inspect compact-handoff --runtime --json ;;
  *) echo '未安裝：只支援 OpenClaw 2026.12.15，請勿降版。' >&2; false ;;
esac
```

[安裝、授權與停用](INSTALL.md) · [GitHub Release](https://github.com/JasperYang0609/openclaw-compact-handoff/releases/tag/v0.3.0) · [成品指紋](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/v0.3.0/plugin/preview.json) · [驗收與限制](SQLITE_VALIDATION.md)

**請使用上方安裝指令。** 預設分支和 GitHub 自動產生的 Source code 壓縮檔是原始碼，不是可直接安裝的外掛。根目錄套件仍是不同的舊 hook。

## 使用前須知

- 重置後可能錯過提前保存的時機。已確認 1,500,000 和 1,500,001 bytes 會漏存，這兩筆是例子，不是漏存範圍的上限。
- 外掛無法證明同一次原生壓縮已正式提交，也無法驗證該次摘要品質。`summary-unavailable` 不代表摘要通過。
- 內建引擎及 Codex 的實際手動、自動壓縮都未驗收。重要決策請另存，勿僅依賴本外掛。
- 交接檔存於本機，遮蔽敏感內容後仍是明文。請限制工作區讀取權限，勿上傳或公開索引。外掛本身不需要額外模型、金鑰或雲端服務。

**English:** This is the official v0.3.0 managed plugin for fresh installations of stock OpenClaw **2026.12.15 only**. Use the pinned Git installer above, not the root package, a source archive or a previous hook. Review both prompts. Local handoffs use only authorized visible text in the same session. Reset-window saves can be missed, and the host does not prove same-compaction commit or summary quality. Live built-in and Codex manual/automatic compaction remain unverified. This is not an upgrade or a backup.

## 舊版資料｜僅限 v0.2.0

<details>
<summary>Historical v0.2.0 hook instructions — not for v0.3.0</summary>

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

1. **Early handoff:** on `main`, both implementations require at least 65% context usage. Transcript size is diagnostic only, never a fallback trigger. This does not compact the session. Existing release pins keep their original behavior.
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

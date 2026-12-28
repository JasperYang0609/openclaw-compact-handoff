# Compact Handoff v0.3.0｜安裝與停用

**只支援官方 OpenClaw 2026.12.15 全新安裝。** 2026.12.16 及其他版本不支援，請勿為此降版。若已有同名 hook、外掛、預覽版或客製版，請勿覆蓋或並用。

## 1. 安裝前確認

在要安裝的帳號、工作區執行 `openclaw --version`、`node --version`、`openclaw plugins list` 及 `openclaw hooks list`。需有 Git 和 GitHub 網路連線。實測環境是 macOS、OpenClaw 2026.12.15、Node.js 24.22.3。若身分不明、版本不合或已有同名項目，先停下。**這不是從 v0.2.0 升級的指令。**

## 2. 執行安裝

以下指令適用 macOS／Linux 的 POSIX shell。它只檢查版本，不會代替你確認是否已有舊版。在互動式終端機審閱來源及「讀取對話」要求。可拒絕；若要求覆蓋或額外權限，請取消。不要貼出完整檢查結果，內含本機資訊。

```sh
case "$(openclaw --version)" in
  'OpenClaw 2026.12.15'|'OpenClaw 2026.12.15 ('*')')
    openclaw plugins install git:github.com/JasperYang0609/openclaw-compact-handoff@f71f984a7410eb5312c3728ab6dd6fb4d6c6dbdc &&
      openclaw plugins inspect compact-handoff --runtime --json ;;
  *) echo '未安裝：只支援 OpenClaw 2026.12.15，請勿降版。' >&2; false ;;
esac
```

1. 來源必須是 `JasperYang0609/openclaw-compact-handoff`，提交 `f71f984a7410eb5312c3728ab6dd6fb4d6c6dbdc`。可先[查看五檔](https://github.com/JasperYang0609/openclaw-compact-handoff/tree/f71f984a7410eb5312c3728ab6dd6fb4d6c6dbdc)與[逐檔 SHA-256](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/v0.3.0/plugin/preview.json)。
2. 僅在接受外掛可讀取對話時確認。取消或被政策拒絕就停止，不要強制安裝或另開權限。
3. 若安裝已完成但檢查失敗，**不要再安裝一次**。只重跑 `openclaw plugins inspect compact-handoff --runtime --json`，核對版本 `0.3.0`、Git 提交、`loaded`、已啟用、已啟動、對話讀取同意、6 個 typed hooks、2 個內部事件及零診斷。不要只看退出碼。
4. 如現有服務提示需重新載入，請由管理員依該服務的維護流程處理。CLI 驗證不代表目前的 Gateway 已載入，也不代表實際壓縮已驗收。

## 3. 運作與資料

只在宿主允許的回呼中讀取同一會話仍可見的內容。通知本身不授權讀取；已授權的提示階段可重新取得當前文字。若權限撤回、會話身分改變、證據不足或已有明確禁止，不會因此擴權或改讀舊檔。請先用不含敏感資料的測試對話確認是否符合需求。

交接檔保存在工作區 `memory/session_handoffs/managed-v1/`，即使經過遮蔽仍是明文。限制檔案權限，避免同步、公開或納入共用索引。可用期限不是自動刪除期限。外掛不自行遷移 JSONL、變更模型或調整壓縮門檻。

- 重置後可能錯過提前保存的時機。已確認 1,500,000 和 1,500,001 bytes 會漏存，這兩筆是例子，不是漏存範圍的上限。
- 外掛無法證明同一次原生壓縮已正式提交，也無法驗證該次摘要品質。`summary-unavailable` 不代表摘要通過。
- 內建引擎及 Codex 的實際手動、自動壓縮都未驗收。重要決策請另存，勿僅依賴本外掛。

## 4. 停用與回復

先確認是本次新裝的外掛。若不符合預期，請在同一環境執行：

```sh
openclaw plugins disable compact-handoff
openclaw plugins inspect compact-handoff --json
```

核對外掛不再啟用。若需讓執行中的 Gateway 套用，請交由管理員安排並核對實際狀態。停用不等於卸載，也不刪除交接檔或會話。不要用舊版覆蓋、匯入舊索引、還原其他人的設定或刪除資料庫。既有安裝與客製版須另訂回退計畫。

## 5. 發行檔驗證

[GitHub Release](https://github.com/JasperYang0609/openclaw-compact-handoff/releases/tag/v0.3.0) 的 `openclaw-compact-handoff-0.3.0.tgz` 是同一份五檔成品，SHA-256：`6a6cacd6821f402cedd0d3be934218efb52d05e0076b7632ae69728ba86790e1`。下載成品和 `SHA256SUMS` 到同一空白目錄後，可使用 `shasum -a 256 -c SHA256SUMS`。GitHub 自動產生的 Source code ZIP/TAR 是開發原始碼，不要安裝。固定 Git 提交不會自動跟隨新版；`openclaw plugins update compact-handoff --dry-run` 僅供預覽。

---

## Historical root hook v0.2.0 only

The remaining sections describe the old hook. Do **not** run them to install, upgrade or roll back the managed v0.3.0 plugin. No restart or change to safeguards is part of preview installation.

<details>
<summary>Show old hook instructions</summary>

This guide is for human operators and AI assistants installing **OpenClaw Compact Handoff v0.2.0**.

## Prerequisites

Before changing anything, verify that OpenClaw already works:

```bash
openclaw --version
node --version
openclaw gateway status
openclaw hooks list
```

Requirements:

- a working OpenClaw installation;
- Node.js 22 or a newer version supported by that OpenClaw release;
- permission to install a hook pack and restart the Gateway;
- `git` available for the pinned GitHub install command.

The hook is model/provider independent. It does not need an LLM API key.

## Stable install

OpenClaw `2026.6.11` does not install a hook-only pack directly from a `git:` source: that path is handled as an extension plugin and rejects an empty `openclaw.extensions` list. Clone the pinned tag, then install the local checkout:

```bash
git clone --branch v0.2.0 --depth 1 https://github.com/JasperYang0609/openclaw-compact-handoff.git
openclaw plugins install ./openclaw-compact-handoff
openclaw hooks enable compact-handoff
openclaw gateway restart
```

Verify discovery and readiness:

```bash
openclaw hooks info compact-handoff
openclaw hooks check
openclaw gateway health
```

Required result:

- `openclaw hooks info compact-handoff` identifies an `openclaw-managed` hook;
- the hook reports `✓ Ready`;
- its events include `message:preprocessed`, `session:compact:before`, `session:compact:after`, and `agent:bootstrap`;
- the Gateway health check succeeds after restart.

Do not report success if only the repository or files were downloaded.

## Local-source install

For development or offline review:

```bash
git clone --branch v0.2.0 --depth 1 https://github.com/JasperYang0609/openclaw-compact-handoff.git
cd openclaw-compact-handoff
npm test
npm run postrun:check
openclaw plugins install .
openclaw hooks enable compact-handoff
openclaw gateway restart
openclaw hooks info compact-handoff
```

Use `--force` only when replacing an existing managed copy:

```bash
openclaw plugins install . --force
```

## Upgrade

1. Record the current version and health:

   ```bash
   openclaw --version
   openclaw hooks info compact-handoff
   openclaw gateway health
   ```

2. Read the new release notes and confirm OpenClaw/Node compatibility.
3. Clone the new pinned release to a fresh directory and install that path with `--force`.
4. Restart the Gateway once.
5. Re-run hook readiness and Gateway health checks.
6. If the hook code or OpenClaw version changed, run an isolated no-delivery compaction smoke before relying on it for customer sessions.

Example upgrade shape:

```bash
git clone --branch <new-tag> --depth 1 https://github.com/JasperYang0609/openclaw-compact-handoff.git openclaw-compact-handoff-<new-tag>
openclaw plugins install ./openclaw-compact-handoff-<new-tag> --force
openclaw hooks enable compact-handoff
openclaw gateway restart
openclaw hooks info compact-handoff
openclaw hooks check
openclaw gateway health
```

Never edit OpenClaw's globally installed bundled `dist` files to upgrade this pack.

## Rollback and removal

### Immediate safe rollback

Disable the hook first, then restart:

```bash
openclaw hooks disable compact-handoff
openclaw gateway restart
openclaw hooks info compact-handoff
openclaw gateway health
```

This stops the hook without deleting recovery evidence. It is the preferred first response to an unexpected behavior.

OpenClaw `2026.6.11` does not expose a dedicated hook-pack uninstall command. Do not assume `openclaw plugins uninstall openclaw-compact-handoff` removes a hook pack; on this version it reports that no plugin was found.

If complete file removal is required:

1. keep the hook disabled;
2. stop or restart the Gateway so no handler is active;
3. inspect the authoritative install record under `hooks.internal.installs` with `openclaw config get hooks`;
4. back up the OpenClaw config;
5. remove only the exact managed hook-pack directory and matching install record using the tools supported by the customer's OpenClaw version;
6. restart and verify Gateway health.

Do not delete `memory/session_handoffs/` during an emergency rollback. Those files are recovery evidence. Data deletion is a separate, explicitly approved action.

## Troubleshooting

### Hook is installed but not Ready

Run:

```bash
openclaw hooks info compact-handoff
openclaw hooks check
node --version
```

The hook requires `node`. If OpenClaw itself rejects the Node version, satisfy the requirement for the installed OpenClaw release before retrying.

### Hook is Ready but behavior did not change

Confirm it is enabled and the Gateway was restarted after installation:

```bash
openclaw config get hooks.internal.entries.compact-handoff
openclaw gateway status
```

The configuration should include:

```json
{
  "enabled": true
}
```

### Gateway does not become healthy

Do not repeatedly restart. Disable the hook, restart once, and compare health:

```bash
openclaw hooks disable compact-handoff
openclaw gateway restart
openclaw gateway health
```

Report the exact failing command and error. Do not claim the installation passed.

### Handoff files do not appear

The hook does not write on every message. It writes only when one of its lifecycle/pressure conditions is met. Verify the hook is enabled and allow a real or isolated compaction event. Do not force a production customer session to grow merely to test it; use a disposable no-delivery session.

### Existing pending or lock artifact

Do not delete it blindly. The pack intentionally fails closed when ownership or recovery state is ambiguous. Verify that no live Gateway/handler owns the artifact, preserve a copy, and follow the release's recovery notes before removal.

## Optional compaction settings

The hook functions without these settings. Apply them only after the operator approves a separate configuration change and the values are evaluated against the active model context windows.

Validation used this OpenClaw safeguard shape:

```json5
{
  agents: {
    defaults: {
      compaction: {
        mode: "safeguard",
        keepRecentTokens: 50000,
        reserveTokensFloor: 30000,
        recentTurnsPreserve: 6,
        identifierPolicy: "strict",
        midTurnPrecheck: { enabled: true },
        memoryFlush: {
          enabled: true,
          softThresholdTokens: 60000,
          forceFlushTranscriptBytes: "2mb"
        },
        postIndexSync: "await",
        truncateAfterCompaction: true,
        maxActiveTranscriptBytes: "20mb",
        notifyUser: true
      }
    }
  }
}
```

These values are not universal percentages. OpenClaw calculates pressure using the active model's context window and token/byte estimates. A smaller fallback model can compact earlier.

`keepRecentTokens` and `recentTurnsPreserve` affect what is retained; they are not a universal trigger percentage.

## Privacy and operational boundaries

- The handler makes no network requests and calls no LLM.
- It writes bounded, redacted operational state under the active workspace.
- It must not be granted broader filesystem permissions than the OpenClaw process already has.
- It does not replace backups or durable project state.
- It does not make native compaction summaries infallible.
- Never publish handoff files from a customer workspace as troubleshooting examples.

## Verification report format for AI installers

An AI installer should return a compact factual report:

```text
STATUS: INSTALLED_AND_VERIFIED | BLOCKED | ROLLED_BACK
OpenClaw version: <actual command output>
Node version: <actual command output>
Installed source: v0.2.0
Hook: Ready | Not Ready
Gateway: healthy | unhealthy | not running before install
Config changed: hook enable/install records only | describe any deviation
Tests performed: <actual commands>
Remaining issue: none | exact blocker
```

A timeout, copied file, or zero-byte output is not proof of success.

</details>

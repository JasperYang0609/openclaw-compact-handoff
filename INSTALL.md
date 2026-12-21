# Installation and Operations Guide

> 本分支 0.3.0-rc.4 為未發布候選，不提供客戶安裝。以下是上一版 RC.3 的獨立隔離測試流程。

## 公版 0.3.0-rc.3：全新隔離環境

這是原作者維護的一份預先建置外掛，**尚不是正式升級**。只在獨立測試環境使用合成資料，不連正式 Gateway、不共用工作區、外掛、帳號、資料庫或憑證。本次實測為 macOS、OpenClaw 2026.12.15、Node 24.22.3。有其他版本、舊 hook、既有外掛、客製版或不確定目前操作環境時，請先停止。

1. 先核對 `openclaw --version`、`node --version`、`openclaw plugins list` 和 `openclaw hooks list`。確定是空白測試環境，且沒有同名項目。請先審閱[固定的五檔成品](https://github.com/JasperYang0609/openclaw-compact-handoff/tree/0802f0c6ac50caf816615a694a5f4d697aea7cd2)與[RC.3 逐檔 SHA-256](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/3bbda3e2870dffc4bdbd0e5f3f2bea78e179296d/plugin/preview.json)。
2. 在可互動的終端機執行以下一行。安裝器需要連到 GitHub；來源審閱及對話讀取同意須本人確認。若要求額外權限、覆蓋、重啟或遇到政策拒絕，停下查明，不加強制參數、不改設定。不要安裝原始碼根目錄、執行舊版 hook 指令或複製舊索引。

```sh
openclaw plugins install git:github.com/JasperYang0609/openclaw-compact-handoff@0802f0c6ac50caf816615a694a5f4d697aea7cd2
```

3. 執行 `openclaw plugins inspect compact-handoff --runtime --json`。核對 Git 來源與完整提交、版本 `0.3.0-rc.3`、已啟用且載入、讀取授權、6 個 typed hooks、2 個內部事件及零診斷。只在本機檢查，不公開完整輸出。這不是實際 Gateway 或模型壓縮測試。
4. `openclaw plugins update compact-handoff --dry-run` 可預覽受管更新。這次固定完整提交，不會自動追蹤新版本。下一版須另核對核准的版本和回退方式；不要以重新安裝覆蓋舊版。

**正常運作範圍：** 安裝同意可在宿主已做讀取授權檢查的提示回呼使用。壓縮通知不等於讀取授權；提示階段只讀當下仍可見、身分相符的紀錄。若前後兩次已授權提示觀察到同一會話壓縮計數增加，也可重新讀取。第一筆計數、資料不足、權限拒絕或換會話都不能據此取回舊內容。沒有額外明示授權時，不會從壓縮通知直接抓正文。若原本已有額外明示授權，才可使用直接壓縮保存和獨立專案指標。不要為了補足功能擴權。舊 JSONL 僅能由宿主依核准流程另行遷移，外掛不自行讀取或遷移。

**停止及回退：** 在確認是該測試環境及該版本後，先用 `openclaw plugins disable compact-handoff` 停用並檢查。`openclaw plugins uninstall compact-handoff --dry-run` 只預覽，實際移除須先核准。保留資料、原始安裝物、設定差異與私有狀態；不刪交接檔或資料庫。舊版應在隔離副本另行演練，不同時啟用兩種讀取器。公開舊版的回退紀錄不能證明任何客製版可回退。詳見[驗收說明](SQLITE_VALIDATION.md)。

## Historical root hook v0.2.0 only

The remaining sections describe the old hook. Do **not** run them to install, upgrade or roll back the managed preview. No restart or change to safeguards is part of preview installation.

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

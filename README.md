# Compact Handoff · 0.3.0

**限官方 OpenClaw 2026.12.15 全新安裝。** 此套件協助在同一段對話接續仍然可見的決策、限制和待辦，不是完整備份。2026.12.16 及其他版本不支援。已有舊 hook、既有外掛或客製版，請停止，不要覆蓋或降版。詳見[繁中安裝與停用說明](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/v0.3.0/INSTALL.md)。

**Fresh installations on stock OpenClaw 2026.12.15 only.** This release covers best-effort, same-session handoff from still-visible text. It is not an upgrade for existing copies. Do not install the source repository root or run the legacy hook alongside this package.

This is the managed OpenClaw extension, not the legacy hook pack. It records bounded, locally redacted historical evidence and injects it only into a revalidated same-session prompt. No API key, network request, model call or change to native compaction thresholds. Files are plaintext even after best-effort redaction. Keep the workspace private. Eligibility expires after one day; this does not erase the archive.

## Compatibility and consent

- Target: OpenClaw **2026.12.15**; release fixture uses Node **24.22.3** on macOS. The installer checks the host/API floor; this build refuses untested runtimes and an explicitly enabled legacy hook. Check for existing copies before installation. An unknown fork must not be replaced.
- Review the source and the conversation-read request in the normal OpenClaw installer. Standard install consent needs no manual configuration for the host-gated prompt, preparation, input and end callbacks. A prompt veto or conversation denial is final. This extension never writes permissions or selects a context engine.
- With install consent alone, unguarded notifications cannot read conversation history. Early capture runs on an eligible prompt build. An eligible same-session post-compaction notification can leave a short-lived in-memory hint, not text or permission. The next authorized prompt can recapture **currently visible** evidence. If a notification is incomplete, a rise in the host compaction counter between two authorized prompts in the same binding can also trigger a fresh read. A first observation alone never does. Neither signal proves a native summary was committed. Missing identity, restart, taint, scope changes or discarded history can prevent recovery. A pre-existing explicit conversation grant also permits direct capture on preprocessed and compaction events and the separate project pointer. No automatic permission expansion.
- Use the host's current store only. In this version legacy JSONL is a migration input, not a live store. Only the operator and the host can migrate it. Never read stale files on an SDK failure. A threshold can be proven without knowing the exact window size; some windows are still unknown. Missing same-compaction native summary evidence remains `summary-unavailable`.

## Recovery limits

The 1,500,000-byte trigger can use a confirmed lower bound on visible UTF-8 events. That is not an exact size. Hidden reset metadata and native summary receipts are not available. A transient projection rebuild after a valid page can qualify for one fresh scan on the next authorized prompt. The scan must match the original prefix and binding. No partial text is stored or reused. A missing first page, changed scope, or second failure cannot resume the scan.

## Review and rollback

Inspect `openclaw plugins inspect compact-handoff --runtime --json` after installation. Verify the pinned source, exact version, enabled/activated/loaded, six typed hooks, two internal events, grant and diagnostics. Inventory is not a functional test. Use a separate synthetic fixture to verify the next-turn envelope, input and same-run end. Success is neither a model comprehension guarantee nor a channel delivery receipt.

To stop this plugin after confirming its identity, use `openclaw plugins disable compact-handoff` and check the result. Coordinate any reload required by the service with its owner. Preserve the prior package, settings and private state separately. Do not import old indexes, pending notices or grants. Never delete handoffs or databases during rollback.

Known limitations: after a reset, early capture can miss the byte threshold, including 1,500,000 and 1,500,001 bytes. These are examples, not a bound. No proof of same-compaction summary commit or quality is available. Live manual and automatic compaction with the built-in and Codex engines has not been verified. Do not rely on this as the only record of important work.

[Source and evidence](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/v0.3.0/SQLITE_VALIDATION.md) · [Release](https://github.com/JasperYang0609/openclaw-compact-handoff/releases/tag/v0.3.0)

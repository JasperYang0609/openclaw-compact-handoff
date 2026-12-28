# Changelog

## Unreleased

- Both the managed plugin and legacy hook now require at least 65% context usage for early handoff. Large transcripts no longer trigger capture when usage is low or unavailable. Byte diagnostics, throttling, compaction callbacks and recovery are unchanged.

## [0.3.0] - 2026-12-21

- Official managed plugin for fresh installations on stock OpenClaw 2026.12.15 only. Use the five-file Git installer in [INSTALL.md](INSTALL.md). The repository root remains a distinct legacy hook.
- Same executable and access contract as the locally tested RC.4. Handoff uses bounded, authorized visible messages; a verified partial read interrupted by projection rebuilding can resume once.
- This release does not cover in-place upgrades, other hosts, exact reset-window accounting or native commit/summary validation. Live built-in and Codex manual/automatic cases remain unverified. See [test evidence and limitations](SQLITE_VALIDATION.md).

### Historical prerelease work

### Managed extension 0.3.0-rc.4 (local only)

- Count a provable minimum of projected event structure, not derived parents, hidden reset rows or history totals. Require encoding evidence before trusting exact all-row charges.
- Permit one fresh, owner-gated replay of an interrupted multi-page read with matched cursor and prefix digests. Preserve the original TTL, generation checks, prompt confirmation and summary-unavailable status.
- Keep the tested host pinned. No customer release, native audit, provider request or live upgrade.

### Managed extension 0.3.0-rc.3 (isolated public preview)

- Provide a pinned five-file Git install target, separately rebuilt and compared in source CI. Do not install the root hook or replace a customized copy.
- Accept ordinary installer consent only on authorized host callbacks. Enforce explicit denial, retirement and hook-conflict checks. Ungated notifications cannot borrow prompt access. Re-read visible evidence on an eligible next prompt; a same-binding accounting increase can cover an incomplete notification.
- Support a conservative 1,500,000-byte threshold proof after reset or branch changes without reporting an exact byte count. Historical size alone is not evidence.
- Add real CLI and hook runner coverage for a migrated synthetic session, withdrawal, complete input, same-run success, replay prevention and pinned update preview. Native summary auditing and live manual/automatic harness validation remain open.

### Managed extension 0.3.0-rc.2 (review only)

- Reject private session keys before lookup. When an early notification was missed, a permitted prompt build can take a bounded snapshot. Keep the project reference independent of transcript injection.
- Confirm one complete envelope in either input field with a successful end for the same run, including reordered callbacks. Protect unfinished attempts for two minutes and allow at most two distinct attempts per generation.
- Record a single terminal event claim and bounded, content-free next-turn warning retries. A queue receipt or drain is not proof of delivery. No import of old handoffs or warnings.
- Extend the packed SQLite test to cover actual compressed payloads, cold storage, read failures, full restoration and bridge recovery. See the [acceptance matrix](SQLITE_VALIDATION.md) for release blockers and test layers.

### Earlier review work

- Review candidate only: build the independent `plugin/` extension with public scoped SDK reads and a revalidated reset-window cursor. The existing hook pack remains a separate artifact. No registry publication or production cutover.
- Add managed lifecycle, fault-injection, packaging and isolated SQLite integration checks. See [limitations and test evidence](SQLITE_VALIDATION.md) before attempting any upgrade. Exact general window metrics, native summary audit and real harness validation remain open.

- Document and provide an optional OpenClaw 2026.12.3 core patch (with regression test) for a native chat runtime being reused on the wrong summary provider. No change to the hook package, its stable release, or its notification policy.

- Synchronize canonical SQLite session reads through public SDK APIs, with bounded pagination and fail-closed identity/cursor/branch checks.
- Add isolated canonical-store regression coverage; retain legacy authority and resilience tests.

All notable changes to OpenClaw Compact Handoff are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use semantic versioning.

## [0.2.0] - 2026-07-17

### Added

- Provider-independent early handoff at 65% context pressure or 1.5 MB transcript size.
- Session-scoped pre/post compaction snapshots with bounded native-summary quality audit.
- One-attempt-per-generation bootstrap lifecycle with 24-hour expiry and explicit unconfirmed status.
- Cross-process filesystem locks, pending-current markers, rollback-aware current/index transactions, and bounded stale-recovery rules.
- Collision-resistant session storage IDs and exact-scope archive retention.
- Authoritative session/transcript binding with owner, path, symlink, device/inode, and post-read identity validation.
- Expanded structured/text/shell credential redaction and UTF-16-safe clipping.
- Bounded state/index/current/transcript reads, redacted quarantine metadata, and fail-closed I/O handling.
- Deterministic P1-C, resilience, authority, post-run, concurrency, redaction, and cleanup tests.
- LLM-oriented `AGENTS.md`, `llms.txt`, complete installation guide, rollback procedure, and cross-platform CI.

### Changed

- Final custom bootstrap content is bounded to 10,000 characters, with 8,000 characters reserved for the session handoff and 2,000 for an optional project recovery pointer.
- Empty operator templates and recursively embedded prior handoffs are excluded.
- Public documentation now states explicitly that this pack supplements rather than replaces OpenClaw native summarization.

### Security

- Handoff reads and writes fail closed on ambiguous ownership, unsafe paths, symlinks, malformed lifecycle state, unresolved transactions, and non-corruption I/O failures.
- Common authorization headers, cookies, private keys, JWTs, GitHub/Slack token forms, query secrets, and long-secret patterns are redacted before bounded evidence is persisted.

## [0.1.0] - 2026-07-16

### Added

- Initial public OpenClaw hook pack for compact-safe session handoffs.
- Basic early, before, after, and bootstrap lifecycle handling.
- Project recovery pointer support.

[0.2.0]: https://github.com/JasperYang0609/openclaw-compact-handoff/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JasperYang0609/openclaw-compact-handoff/tree/v0.1.0

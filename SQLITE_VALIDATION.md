# Managed SQLite handoff — review report (2026-12-20)

**Do not roll out this branch.** The new package under `plugin/` is a review candidate, not the root hook pack, a production release, or a verified in-place update for any downstream fork. No native threshold, compaction implementation, production profile, delivery setting, private handoff or deployed code was changed. No inference, external message or forced live compaction is part of this evidence.

## Compatibility and provenance

| Source | Scope and evidence |
|---|---|
| `v0.2.0` (`9c0ae77de5609a1f7e36033b4a66d7f729ab0f61`) | Published legacy four-event hook; clean installation and rollback reference, not a managed extension. |
| `56ca16dcd353b97a8c558ae59da60855a3319452` | Reviewed public base, also named 0.2.0, but newer than the tag. Has a canonical reader relying on a subpath now listed as private-local. Its four-event handler is not a downstream typed plugin. |
| `plugin/` 0.3.0-rc.1 | The candidate is the Git revision containing this report. Node 24.22.3, npm 10.9.8, macOS, OpenClaw 2026.12.15 (`5a832c2`). Version gated. Public SDK for candidate reads; same-version source test helpers for synthetic fixture writes only. No SDK internals, vendor files or runtime npm dependencies shipped. |
| Separately customized installations | Source, bridge tests, warning route, deployed file hashes and rollback artifact must be compared before upgrading. Same package name or version is not sufficient. |

The minimal negative fixture is **not** an OpenClaw schema. The public base recovered the marker on legal legacy JSONL, refused the minimal SQLite case, and **did recover** the marker with a full host-created SQLite fixture in the local baseline probe. This does not reproduce or disprove a downstream build's empty-file behavior. The candidate prevents metadata-only handoffs and avoids depending on restricted raw transcript reads, even when stale files exist. It does not claim feature parity with unseen code.

## Implementation and limits

- `plugin/src/index.mjs`: six typed hooks (`before_compaction`, `after_compaction`, `agent_turn_prepare`, `before_prompt_build`, `llm_input`, `agent_end`) and two internal events (`message:preprocessed`, `agent:bootstrap`). Only `before_prompt_build` can inject. Preparation and bootstrap are intentionally inert. No registration as a context engine. Requires explicit conversation access, enabled extension, compatible host and no prompt veto; a manifest declaration alone does not activate this candidate.
- `snapshot.mjs`: drain `readSessionTranscriptVisibleMessageDelta` with the host's `reset-window` boundary. A bounded scan (32 pages, 4,096 messages, 32 MiB aggregate, 2 MiB per page) keeps a bounded recent tail, not full history on disk. Stop rather than publish a partial drain. Require ordinary user evidence, filter forwarded/system/tool/command/recursive material, mask common credentials before clipping. 1,200 UTF-16 units per excerpt, 8,000 per body, 10,000 per envelope. No untrusted hook `messages` fallback.
- `managed.mjs`: host forward/reverse lookups, context and marker checks, epoch revalidation using a fresh visible prefix and opaque cursor digest. No raw cursor or source IDs saved. A second identity and cursor check precede the atomic commit. Private per-scope `managed-v1` index plus immutable snapshots; no migration or fallback to old handoffs. Failed writes do not advance successful state. Reject unproven ID changes or withheld continuity. One-day eligibility, two distinct attempts at most, full envelope confirmation and successful same-run end. A warning is a local log, not a delivery receipt. Projection revalidation is conservative, not a host transaction spanning filesystem writes.
- Early saves: 65% of trusted fresh version-2 current usage and effective budget **or** 1,500,000 decimal bytes proven for the current window. Preserve 75% high band, 5-minute minimum, directional checks, 10,000-token increment, 20-minute refresh and clock rollback. No usage accumulation. `readTranscriptStatsAsync` alone measures history including separators. Only when two stable stats samples match every distinct visible event, contiguous ordinals, full wire costs and count can separators be removed. Raw sequence numbers can start at zero. Headers, resets, abandoned paths, compaction and invisible rows commonly make byte evidence **unknown**. Never infer from one page, file size, message text or the DB. Example synthetic reset: 1,530,798 history bytes, just 262 visible message-event bytes; neither is the exact reset-window total including the boundary.
- `summary-unavailable` is intentionally not a pass. The hook has no trusted compaction ID + committed native summary. Neither the last assistant answer nor a prior summary is used instead. No cross-ID handoff or speculative retry. Older project-pointer and downstream delivery integrations are not inferred from the public hook.

## Acceptance matrix

PASS applies only to the stated test layer. The host suite uses the **packed entry**, a test registration harness, official host SQLite creation/writes and the installed public SDK. The CLI install test separately verifies the real loader. A synthetic compaction row and hook notifications are **not** an actual harness compaction.

| ID | Result | Evidence / remaining limitation |
|---|---|---|
| T01 | PASS | Original hook authority, legacy JSONL, redaction and resilience suites retained. |
| T02 | PASS | Two host-created SQLite-only sessions, multiple pages; recovered unique decision, restriction and next action. |
| T03 | PASS | Deliberately stale sidecars after setup, empty/denied/oversized reads; no stale marker in A's handoffs or prompt. |
| T04 | PASS | All three one-byte boundaries in unit tests; low-ratio, high-byte real all-message fixture. General windows remain blocked under T09/T10. |
| T05 | PASS | 308,749/308,750 and 167,959/167,960 unit edges; separate small high-pressure SQLite session. |
| T06 | PASS | Either known signal can trigger; no user evidence, unsupported metrics and untrusted freshness cannot publish a blank handoff. |
| T07 | PASS | High/soft transitions, timing and token edges, reset and retry after failure. |
| T08 | PASS | Distinct agents, workspaces and conversation keys with the same session ID; wrong key, workspace, audience and marker denied. |
| T09 | BLOCKED | Real preserve-tail reset, clear reset and branch-switch text isolation passed. Exact bytes of general active/reset windows are not exposed. |
| T10 | BLOCKED | UTF-8, Japanese, Chinese, emoji and raw-vs-wire counts verified. No independent public original-length proof for compressed/cold rows. |
| T11 | PASS | Actual multipage scan plus injected duplicate, no progress, oversized entry, reset and rebuilding responses. |
| T12 | PASS | Negative fixtures for rotation, permission withdrawal, retired invocation, incognito, taint and cache-only operation. Not a production owner-reload test. |
| T13 | BLOCKED | Before with/without messages and missing-summary fallback verified. No host proof of pending-to-committed native summary transition. |
| T14 | BLOCKED | No authorized, generation-bound native summary/audit on this path. Legacy audit tests do not fill this gap. |
| T15 | PASS | Delayed older write, atomic rename failure, retry, no-op completion, duplicate notification and lock tests. No claim of power-cut testing. |
| T16 | PASS | Whole envelope only, wrong run/fragment/duplicate/failed end rejected; one bounded retry and one terminal warning. Verified append and settlement with real SQLite and simulated hook events. |
| T17 | PASS | Role and source filters, recursive handoff, false credential, tool, commands, branch and other-scope negative checks. |
| T18 | NOT RUN | See harness matrix below. No live model or app-server invocation. |
| T19 | BLOCKED | Busy, denial, timeout, unsupported schema, cold-error injection and stalled pages fail closed. No real cold-store restore or worker fault proof. |
| T20 | PASS | Disposable CLI install and rollback for the **public tagged hook**. Does not verify recovery of another distribution. |

| Actual compaction | Manual | Automatic |
|---|---|---|
| OpenClaw built-in | NOT RUN | NOT RUN |
| Codex app-server | NOT RUN | NOT RUN |

No live credentials or paid calls were used. A replay, a mock Codex server, a slash string sent to `agent`, a truncation or a SQLite maintenance operation is not this gate. Follow the pinned host's `docs/cli/sessions.md`, `docs/plugins/hooks/reference.md`, `docs/plugins/sdk-runtime/agent.md`, `docs/plugins/sdk-subpaths.md`, and `docs/plugins/codex-harness-runtime/compaction.md`. Codex owns native compaction; the mirror does not expose a human-readable native summary.

## Reproduce without a customer profile

Use a trusted, isolated development checkout, not the copy loaded by a live Gateway. Do not run tests/builds in a managed installation. The old CI tests run on Node 22; use the supported host runtime for the SQLite gate. The latter requires macOS sandbox-exec, Node 24.22.3, a trusted local OpenClaw 2026.12.15 package and a matching host test checkout with its `tsx` dependency already installed. Verify the checkout source and version first. The acceptance run used test write helpers from a checkout with no changes against `5a832c2` in the relevant session, state, test utilities and SDK paths. Test-only source helpers are **not** dependencies of the installed plugin.

```sh
npm ci --ignore-scripts --no-audit --no-fund
git diff --check
npm run check:push
# Supply these to this command only, not to a live process:
CH_HOST_PACKAGE=/path/to/openclaw-package \
CH_HOST_TEST_SOURCE=/path/to/matching-host-checkout \
  npm run test:sqlite-host
# Only the subdirectory produces the managed artifact:
(cd plugin && npm pack --offline --ignore-scripts)
```

`check:push` runs the existing suites, the managed unit and package tests, post-run check, root dry-run pack and workflow contract. Default CI **does not** certify OpenClaw integration. It prints `NOT RUN` when the host paths are absent. The separate `test:sqlite-host` refuses a missing prerequisite. The harness starts with a fresh private profile, a minimal environment, no network access, no production store, no credential input and writes restricted to the temporary tree. It verifies session deletion by expected ID and readback, waits for the worker to exit, removes its own temporary tree and checks absence. The fixture writer and SDK can briefly report overlapping leases while releasing separate handles. This is not a clean-checkpoint assertion about any production database. Do not force a checkpoint.

### Verified local artifact (not a release)

- `openclaw-compact-handoff-0.3.0-rc.1.tgz` SHA-256: `fabc98e352b3d6fb8373223ff9f196c17c10713579844d8685da5b6747f651c6`.
- `dist/index.js` SHA-256: `fadb9289b1015136c3d3a37231bc7adbccccb82418dd76c9c48f46138903a5cb`. The five files are LICENSE, README.md, dist/index.js, openclaw.plugin.json and package.json. Tar metadata and tool versions can change a locally repacked archive. Revalidate the exact bytes before any future installation.
- 13 deterministic managed tests; the public SQLite fixture produced both distinct early triggers, preserved authorized text, confirmed an entire envelope after an append, rejected old/foreign content, and deleted both scoped sessions (2/2). No real session contents were collected. No live Gateway readiness or conversation-delivery claim.

## Tested rollback and release gate

1. In a fresh, no-network test profile only, install the reviewed pinned `v0.2.0` hook pack with `plugins install`, enable the hook and check local inventory. Record source, four events and original handler SHA-256 `67da5350d178608698415eabf71613d6624277a5e7dd691bf1a71139b80a8eab`. Retain the original package and settings.
2. Disable the old hook and verify it is no longer loadable. Install only the reviewed candidate archive using `plugins install` with `--no-enable`. Review the local source and requested conversation capability first. Do not bypass an install-policy block. Explicitly enable only the test plugin in the disposable profile and grant the documented hooks there. Do not enable two readers.
3. `plugins inspect compact-handoff --runtime --json`: check the **status**, not just exit code. Observed `loaded`, enabled, activated, six typed hooks, two internal events, matching installed JS and no diagnostics. This was a local CLI inspection, not a running production Gateway.
4. In the same disposable profile uninstall only the candidate, re-enable the preserved legacy hook, then verify its source, handler hash, enabled/loadable flag, four events and a synthetic handoff sentinel unchanged. No customer directory or config is part of this test. Never uninstall an unknown fork this way. For that fork retain and test its own approved package, config delta and state separately. Returning to an older version also returns its limitations.

**Stop before production:** obtain and compare the deployed distribution's sanitized source, tests and rollback artifact; confirm eligibility of a non-engine observer for this documented cursor under host admission; validate actual built-in/Codex manual and automatic compaction and the native post-compaction turn. The minimum upstream additions are an owner-authorized active-window result (scope, branch/reset/rewrite revision, event count, uncompressed original UTF-8 bytes excluding separators and readiness), and a same-compaction committed/pending/unavailable audit tied to that revision and any successor ID. Do not open SQLite, inspect unrelated sessions or import restricted SDK bundles to compensate. No change to delivery, warning routing, host policy or live settings is authorized by this report.

See [security review](SECURITY_DELTA_SQLITE.md).

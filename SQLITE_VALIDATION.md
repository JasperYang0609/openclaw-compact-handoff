# Compact Handoff v0.3.0 — release boundary, 2026-12-21

**Supported distribution:** the [five-file managed plugin](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/v0.3.0/plugin/preview.json), fresh stock 2026.12.15 installations only. This is a best-effort same-session visible-text handoff, not native compaction assurance. Neither the source root nor a GitHub source archive is the installer. [Installation and safe disablement](INSTALL.md).

- Installer commit `f71f984a7410eb5312c3728ab6dd6fb4d6c6dbdc` · tree `10798aa41b40500921886460aefeb13c8a6a3eee` · archive SHA-256 `6a6cacd6821f402cedd0d3be934218efb52d05e0076b7632ae69728ba86790e1`.
- JS SHA-256 `ceec24ccde18c4207bf8bd26e95d32040fe0273639ad90f02639b069a39d2c43`. Only version metadata and documentation differ from the RC.4 package. The contract and thresholds are unchanged. The prior full-function gates below have not been reclassified as passes.
- Known exclusions: T09 misses after reset (including 1,500,000 and 1,500,001 bytes; not limited to those cases), T13/T14 lack same-compaction native commit/quality evidence, T18 live built-in and Codex manual/automatic flows unverified (0/4). Other hosts including 2026.12.16, existing installations and custom rollbacks are out of scope.
- Release checks: run `npm run check:push`, the independent `npm run test:sqlite-host` in the isolated 12.15 environment described below, exact-source CI, a clean public install and disablement readback. See the [release record](https://github.com/JasperYang0609/openclaw-compact-handoff/releases/tag/v0.3.0) for the version-specific results. Source CI alone is not host evidence.

## Historical: RC.4 evaluation (before the limited-scope decision)

### What changed and how to falsify it

- On the pinned 2026.12.15 implementation, `projectVisibleMessageEntry` in `src/plugin-sdk/session-transcript-runtime.ts` passes through the original message, event ID and optional timestamp. For a well-formed visible message, the UTF-8 string payload and its unavoidable JSON structure are a lower bound, not a reconstructed event. Do not add `parentId` (a join), sequence, hidden reset, header, optional escaping or old branch bytes. For other shapes keep just literal evidence. The independent per-page cost and two stable history samples must corroborate the complete, distinct contiguous drain. A proven threshold does **not** set `bytesKnown`.
- `session-transcript-read-bytes.ts` may charge native SQLite text bytes. For all-event equality, require a non-UTF-16 witness: at least one fully accounted page (excluding one separator per event) is odd or shorter than twice its plain string code-unit count. UTF-16 cannot meet either condition. Otherwise preserve unknown size and only the independent lower-bound or pressure path. A complete drain of projected messages is not generally all events.
- A temporary `projection_rebuilding` between pages during an authorized deferred capture can arm **one** fresh scan on the next admitted prompt. Rotate the slot on rejection too. Require the same owner, scope, counter, actor, manifest generation, original TTL and matching re-read prefix. Never carry text across the interruption or change a summary status on that basis. A first-page failure has no anchor and cannot be resumed. See `scripts/test_projection_recovery.mjs` and `scripts/test_window_evidence.mjs`; the interruption and alternate encoding cases are fault injection, not a claim of a live failure.

### RC.4 results — isolated and offline, not a release

- OpenClaw 2026.12.15 / Node 24.22.3 / npm 10.9.8, macOS. Local five-file commit `893823932e296bff352635caeaefde239f080755`, tree `30f4ad607fcc660ad24a521021a2e6229137c6cc`. Archive SHA-256 `dede66f480e7e0e06253602419947639b823f9d9c2a70a9fd2fb1264fdd4b49e`. Same archive digest in both host fixtures, the reset comparison and the standalone package check. The installer used a synthetic local Git fixture with the identical tree, not a download from GitHub. Public RC.3 and the old tag remain unchanged.
- `npm run check:push`: passed locally, including 51/51 managed tests, existing legacy suites, post-run, package checks and workflow contract. The optional host step in this command is not integration evidence. The independent `npm run test:sqlite-host` passed: 3,382 runtime files matched; unapproved install refused; accepted fixture loaded 6 + 2 callbacks; dry-run preserved config; synthetic accounting, matching input and same-run end, and denial after install verified. Restore checked 155 rows including 154 compressed rows. Missing/corrupt archives refused. Temporary overlapping lease notices occurred; fixture handles closed, 2/2 and 1/1 scoped deletions read back, profile absence confirmed. No running Gateway or live model claim.
- An ancillary literal scan matched the existing private-key and token-prefix redaction patterns. The sole matched bundle line was byte-identical to RC.3. No credential material was found. The original package checks and all prior tests remain unmodified.

Low pressure, independent fresh reset-window observations on the same five synthetic fixture inputs (seven pages each; original event sizes known to the fixture only):

| Active bytes | RC.3 save | RC.4 save | Required | Result |
|---:|---|---|---|---|
| 1,499,999 | no | no | no | PASS |
| 1,500,000 | no | no | yes | FAIL |
| 1,500,001 | no | no | yes | FAIL |
| 1,500,249 | no | yes | yes | PASS |
| 1,504,000 | yes | yes | yes | PASS |

For the first three samples, only the discarded predecessor and the hidden reset parent length changed. The eight visible messages, 1,498,647 literal bytes, 1,499,907 page bytes and 1,510,278 history bytes were indistinguishable for sizing. Cursors are opaque, not raw sizes. The fourth sample has only 1,498,897 literal bytes but provably sufficient message structure. The new save contained the current decision, constraint and next step with `thresholdProven` true and `bytesKnown` false. Both runs verified scoped cleanup (2/2). **T09 still fails at the two hidden boundaries.** Do not change the threshold or use whole history to force a pass.

### Remaining upstream contract

1. **T09:** Return exact `resetWindowStats` on the final authorized page of the same fenced snapshot (`session-accessor.sqlite-active-events.ts`). Include readiness, original uncompressed UTF-8 byte count, event count and an opaque branch/reset/rewrite revision. Apply retained-history rules and count the reset; otherwise count the header once. Exclude separators and abandoned branches. Unknown encoding must remain unavailable. A count or threshold boolean alone does not distinguish the counterexample below.
2. **T13/T14:** Provide an owner-bound `pending` / `committed` / `unavailable` result tied to item, entry, revision and any accepted successor after atomic compaction commit. Expose same-item quality facts (missing fields, length, citations, degradation), not the summary body. Codex needs its own receipt: a mirror append or callback is not commit evidence. Do not use an older summary or a last assistant message.
3. **T18:** Built-in and Codex, each manual and automatic, remain **NOT RUN (0/4)**. Real compaction and downstream live rollback require separate approved test conditions; no paid calls, live configuration or customer upgrade in this candidate.

---

## Historical: managed SQLite handoff — 0.3.0-rc.3 isolated preview report (2026-12-20)

**Do not roll out that preview.** The new package under `plugin/` is a pinned test candidate, not the root hook pack, a production release, or a verified in-place update for any downstream fork. No native threshold, compaction implementation, production profile, delivery setting, private handoff or deployed code was changed. No inference, external message or forced live compaction is part of this evidence.

## Compatibility and provenance

| Source | Scope and evidence |
|---|---|
| `v0.2.0` (`9c0ae77de5609a1f7e36033b4a66d7f729ab0f61`) | Published legacy four-event hook; clean installation and rollback reference, not a managed extension. |
| `56ca16dcd353b97a8c558ae59da60855a3319452` | Reviewed public base, also named 0.2.0, but newer than the tag. Has a canonical reader relying on a subpath now listed as private-local. Its four-event handler is not a downstream typed plugin. |
| Initial candidate `f524e06289c223dfb3ad0a32764ded089ca3ed2d` | Managed 0.3.0-rc.1. Logging alone did not preserve the downstream warning lifecycle. |
| `db291239ec6ec0356ec5d2c64ea5d001a3a7e8cc` | Previous review candidate 0.3.0-rc.2. Required manual hook grants even when the host had already accepted installation consent. Not the installer target. |
| `plugin/` 0.3.0-rc.3 | See [RC.3 pin](https://github.com/JasperYang0609/openclaw-compact-handoff/blob/3bbda3e2870dffc4bdbd0e5f3f2bea78e179296d/plugin/preview.json) and [isolated installation](INSTALL.md). macOS, Node 24.22.3, npm 10.9.8, OpenClaw 2026.12.15 (`b80c9b76fdf7cf432349578444a44291cfa2ac54`). Separate five-file package. Public SDK for candidate reads. Host source helpers only for disposable fixtures, maintenance and assertions. |
| Separately customized installations | A sanitized source snapshot was compared offline. Both original build outputs matched the supplied digests. Six original suites, post-run checks and pack dry-run passed on that baseline. This is not proof of ancestry, production loading, customer rollback or full behavioral equivalence. |

The minimal negative fixture is **not** an OpenClaw schema. The public base recovered a marker on legal legacy JSONL, refused the minimal SQLite case, and recovered the marker with a full host-created SQLite fixture. On the separate baseline all four legacy cases retained the marker. With the minimal SQLite input the byte trigger produced no handoff; the other three paths produced files without that marker. File presence is not successful recovery. The managed implementation uses a scoped projection instead of treating a marker as a file. It requires eligible text and never tries a stale sidecar.

In a scratch build, combining the baseline's shared text/file primitives with the guard changes and upstream managed lifecycle reproduced the **rc.2** reviewed JS and archive byte for byte. This comparison has not been repeated for rc.3. This tests that composition, **not** the old entry with a drop-in reader. Do not install a source snapshot or import its old state. No downstream snapshot or private test data is distributed here.

## Implementation and limits

- `plugin/src/index.mjs`: six typed hooks (`before_compaction`, `after_compaction`, `agent_turn_prepare`, `before_prompt_build`, `llm_input`, `agent_end`) and two internal events (`message:preprocessed`, `agent:bootstrap`). No engine registration. Requires host-authorized conversation access, enabled extension, tested version and no prompt veto. See `public.mjs` below. Only `before_prompt_build` injects transcript evidence. It can also attempt early capture under the same deadline if the notification was missed, not when history is withheld.
- `public.mjs`: on this host the installer grants consent, while the dispatcher controls prompt, preparation, input and end access. Do not treat bare compaction or internal events as gated calls. Without an existing explicit grant, after-compaction can at most record a bounded, non-content wake-up. The next eligible prompt rebinds and reads the then-visible projection. It can also observe an increase between two authorized prompts using the host's `compactionCount` (absent starts at zero in `session-entry-projection.ts`). A first reading alone, wrong binding or unchanged count cannot do this. Late accounting after a signal is conservatively consumed. Neither mechanism proves a committed summary. Untagged or tainted notifications cannot read data; no guess on a changed session. An explicit pre-existing grant can still enable direct capture and the project pointer. No grant is written by the plugin.
- `snapshot.mjs`: drain `readSessionTranscriptVisibleMessageDelta` with the host's `reset-window` boundary. A bounded scan (32 pages, 4,096 messages, 32 MiB aggregate, 2 MiB per page) keeps a bounded recent tail, not full history on disk. Stop rather than publish a partial drain. Require ordinary user evidence, filter forwarded/system/tool/command/recursive material, mask common credentials before clipping. 1,200 UTF-16 units per excerpt, 8,000 per body, 8,500 per envelope plus at most 1,400 for the independent project pointer, under the 10,000 combined limit. No untrusted hook `messages` fallback.
- `managed.mjs`: current forward/reverse binding, workspace, audience, privacy and marker checks. Recompute the visible prefix and cursor digest before reuse. Recheck before atomically publishing private per-scope `managed-v1` state referencing immutable snapshots. No raw cursor, raw lookup IDs, automatic migration or fallback to old handoffs. No filesystem transaction spanning the host. Reject unproven ID changes. One-day eligibility, two distinct attempts, two-minute grace for unfinished runs. A changed prompt build on the same outstanding run can recover the same envelope. Require exactly one complete envelope across `prompt` and `systemPrompt` plus a successful same-run end, including a late input callback.
- `bridge.mjs`: bootstrap may add a separate bounded, checked project pointer, never a second transcript. Preparation observes warning drains only. Persist a single terminal event claim before emitting. No event replay on an ambiguous result. Retry only the keyed, content-free queue operation: at most four distinct route claims in the original day. A new generation cannot inherit a previous key. Host deduplication covers pending entries, not arbitrary replays after consumption. Acceptance and drain prove neither model comprehension nor channel delivery.
- Early saves: 65% of trusted fresh version-2 current usage and effective budget **or** 1,500,000 decimal bytes proven for the current window. Preserve 75% high band, 5-minute minimum, directional checks, 10,000-token increment, 20-minute refresh and clock rollback. No usage accumulation. `readTranscriptStatsAsync` alone measures history including separators. Only when two stable stats samples match every distinct visible event, contiguous ordinals, full wire costs and count can separators be removed. Raw sequence numbers can start at zero. Headers, resets, abandoned paths, compaction and invisible rows commonly make byte evidence **unknown**. Never infer exact size from one page, file size, message text or the DB. A separate one-sided proof requires a completed scan, contiguous unique visible ordinals, stable and sufficient history counts/bytes, and page costs supporting at least 1,500,000 UTF-8 bytes of literal text. If so, `thresholdProven` can be true while `bytesKnown` remains false. No header, metadata, old branch, JSON reserialization or invisible byte is added to that lower bound. Example synthetic reset: 1,530,798 history bytes, just 262 visible message-event bytes; neither is the exact reset-window total including the boundary.
- `summary-unavailable` is intentionally not a pass. The hook has no trusted compaction ID + committed native summary. Neither the last assistant answer nor a prior summary is used instead. No cross-ID handoff or speculative retry. The minimum needed from the host is set out below.

## Acceptance matrix

**16 PASS, 3 BLOCKED, 1 NOT RUN.** T18 groups four unrun native cases. This is not production approval.

PASS applies only to the stated test layer. The host suite uses the **packed entry**, a test registration harness, official host SQLite creation/writes and the installed public SDK. The separate CLI install test verifies the real loader, approval boundary and host hook runner with synthetic input. A synthetic compaction row and hook notifications are **not** an actual harness compaction.

| ID | Result | Evidence / remaining limitation |
|---|---|---|
| T01 | PASS | Original hook authority, legacy JSONL, redaction and resilience suites retained. |
| T02 | PASS | Two host-created SQLite-only sessions, multiple pages; recovered unique decision, restriction and next action. |
| T03 | PASS | Deliberately stale sidecars after setup, empty/denied/oversized reads; no stale marker in A's handoffs or prompt. |
| T04 | PASS | All three one-byte boundaries in unit tests; low-ratio, high-byte real all-message fixture. General windows remain blocked under T09. |
| T05 | PASS | 308,749/308,750 and 167,959/167,960 unit edges; separate small high-pressure SQLite session. |
| T06 | PASS | Either known signal can trigger; no user evidence, unsupported metrics and untrusted freshness cannot publish a blank handoff. |
| T07 | PASS | High/soft transitions, timing and token edges, reset and retry after failure. |
| T08 | PASS | Distinct agents, workspaces and conversation keys with the same session ID; wrong key, workspace, audience and marker denied. |
| T09 | BLOCKED | Preserve-tail, clear reset and branch-switch isolation passed. Each also triggered at low pressure with over 1.5 MB of visible text; large retired history alone did not. Moving stats, mismatched ordinals and under-reported pages cannot prove the threshold. A window whose metadata makes it large but whose text alone is smaller can still miss capture. General exact bytes are not exposed. |
| T10 | PASS | Controlled all-message window: 154 compressed rows and one plain row. 1,544,705 original UTF-8 bytes, 1,544,859 with separators. Cold archive retained all 155 navigation rows but zero hot payloads. Low-ratio byte trigger recovered multilingual text. Restored 155/155 records match exactly. This is not a general byte API. |
| T11 | PASS | Actual multipage scan plus injected duplicate, no progress, oversized entry, reset and rebuilding responses. |
| T12 | PASS | Rotation, grant withdrawal, retired invocation, taint, cache-only, no-store and ephemeral cases. Three private key forms rejected before querying an entry. Not a production owner-reload test. |
| T13 | BLOCKED | Before with/without messages and missing-summary fallback verified. No host proof of pending-to-committed native summary transition. |
| T14 | BLOCKED | No authorized, generation-bound native summary/audit on this path. Legacy audit tests do not fill this gap. |
| T15 | PASS | Delayed older write, atomic rename failure, retry, no-op completion, duplicate notification and lock tests. No claim of power-cut testing. |
| T16 | PASS | Whole envelope only, either input field, same-run and delayed confirmation, grace and rebuild, failed/missing end, two attempts. One terminal event claim, stable-key retry, re-registration, old drain rejection, expiry and exact drain. Real SQLite with simulated callbacks and route doubles; not live delivery. |
| T17 | PASS | Role and source filters, recursive handoff, false credential, tool, commands, branch and other-scope negative checks. |
| T18 | NOT RUN | See harness matrix below. No live model or app-server invocation. |
| T19 | PASS | Real missing and same-size corrupt cold archives: host restore worker rejected invalid bytes, packed hook returned within six seconds on corruption, no stale prompt or overwrite. Original file restored and recovered. Busy, denial, deadline, unsupported schema and stalled pages by fault injection. No worker crash or real DB outage induced. |
| T20 | PASS | Disposable CLI install and rollback for the **public tagged hook**. Does not verify recovery of another distribution. |

| Actual compaction | Manual | Automatic |
|---|---|---|
| OpenClaw built-in | NOT RUN | NOT RUN |
| Codex app-server | NOT RUN | NOT RUN |

No live credentials or paid calls were used. A replay, a mock Codex server, a slash string sent to `agent`, a truncation or a SQLite maintenance operation is not this gate. Follow the pinned host's `docs/cli/sessions.md`, `docs/plugins/hooks/reference.md`, `docs/plugins/sdk-runtime/agent.md`, `docs/plugins/sdk-subpaths.md`, and `docs/plugins/codex-harness-runtime/compaction.md`. Codex owns native compaction; the mirror does not expose a human-readable native summary.

## Reproduce without a customer profile

Use a trusted, isolated development checkout, not the copy loaded by a live Gateway. Branch CI uses Node 22 for stand-alone tests only. The host gate requires macOS sandbox-exec, Node 24.22.3 and a trusted local OpenClaw 2026.12.15 package with a matching test checkout and `tsx` already installed. The SDK build and fixture checkout both reported `b80c9b76fdf7cf432349578444a44291cfa2ac54`. Compared with `5a832c2`, the checked session, state and test utility directories matched. The checked SDK tree differed by one unrelated type export. This does not certify another binary. Test-only host source is never an installed dependency.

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

### Preview installation and provenance (not a stable release)

The real `plugins install` test uses a fresh **local Git** repository created solely from the five packed files. Noninteractive source acknowledgement is scoped to that empty fixture. Installation without the required capability acceptance failed before registration. After acceptance the installer enabled the plugin with no hook override; `plugins inspect --runtime` reported the accepted grant, six typed hooks, two internal events, the expected Git revision, matching JS and no diagnostics. `plugins update --dry-run` retained that revision, configuration and JS; this does not demonstrate a move to a different revision.

The host Doctor dry-run, import and inspection read one synthetic JSONL session with two events. The test then queried the migrated SQLite store, not the old file. The matching checkout loader and hook runner received the same installer config as the installed SDK; the five SDK entry modules were compared before use. A synthetic notification, then the next authorized prompt, one matching input and successful end settled a single envelope. A late counter update did not replay it. After a new synthetic message, an incomplete notification alone did nothing; a fixture-only counter increase caused one new read and confirmed envelope. Explicit veto prevented a subsequent read/write. The migrated session was deleted and absence confirmed (1/1). No production account or model participated. This proves the admitted local observer path, not a native compaction or universal gateway behavior.

- Git installation commit: `0802f0c6ac50caf816615a694a5f4d697aea7cd2`. Five-file tree: `7c24f7131a4439c281e611212d44427ede5f6ad3`. Compare per-file SHA-256 in `plugin/preview.json` at source `3bbda3e`. The source test rebuilds the package and compares all five files. The independent install commit carries no legacy source or CI workflow.
- The first fixture process uses the official test checkout's compiled SDK and scoped TypeScript writers. All JS files from the installed distribution must match the test checkout byte for byte before running. This prevents a global `tsx` alias from redirecting SDK calls and gives the mixed-mode worker its development dependency without changing the installed runtime. The second profile uses the original installed CLI and public SDK plus the matching loader and runner as test tools. A private Unix socket under the temporary profile supports local CLI subprocesses. External networking is denied. The two fixture archives must have identical digests.


- `openclaw-compact-handoff-0.3.0-rc.3.tgz` SHA-256: `54c0f95e5a5a0edc59be3fa5ef3f10b9c9b4f542dd6908f742acd850baffb5d0`.
- `dist/index.js` SHA-256: `b63dbbad5ab99eeb73ce3d42ae16b6444deb4d3d75057998cb516bb38b24dcaf`. The five files are LICENSE, README.md, dist/index.js, openclaw.plugin.json and package.json. Tar metadata and tool versions can change a locally repacked archive. Revalidate the exact bytes before any future installation.
- Deterministic managed tests are separate from the host gate; the public SQLite fixture produced both distinct early triggers, preserved authorized text, confirmed an entire envelope after an append, rejected old/foreign content, and deleted both scoped sessions (2/2). No real session contents were collected. No live Gateway readiness or conversation-delivery claim.

## Tested rollback and release gate

1. In a fresh, no-network test profile only, install the reviewed pinned `v0.2.0` hook pack with `plugins install`, enable the hook and check local inventory. Record source, four events and original handler SHA-256 `67da5350d178608698415eabf71613d6624277a5e7dd691bf1a71139b80a8eab`. Retain the original package and settings.
2. Disable the old hook and verify it is no longer loadable. Install only the reviewed candidate archive using `plugins install` with `--no-enable`. Review the local source and requested conversation capability first. Do not bypass an install-policy block. Explicitly enable only the test plugin in the disposable profile and grant the documented hooks there. Do not enable two readers.
3. `plugins inspect compact-handoff --runtime --json`: check the **status**, not just exit code. Observed `loaded`, enabled, activated, six typed hooks, two internal events, matching installed JS and no diagnostics. This was a local CLI inspection, not a running production Gateway.
4. In the same disposable profile uninstall only the candidate, re-enable the preserved legacy hook, then verify its source, handler hash, enabled/loadable flag, four events and a synthetic handoff sentinel unchanged. No customer directory or config is part of this test. Never uninstall an unknown fork this way. For that fork retain and test its own approved package, config delta and state separately. Returning to an older version also returns its limitations.

The host test uses session test writers, activity control and archive maintenance. Only the fixture examines anonymous aggregates for those synthetic rows. The installed package contains no SQL. After the candidate's public read, a fixture-only restoration check compares all hot events against the generated inputs. A public read can trigger host-managed cold restoration; the plugin never controls maintenance or fallback. Refusal codes include `scope-reset`, `projection-unavailable`, `oversize`, `timeout`, `no-user-evidence` and `handoff-unavailable`. They are not successful saves.

**Stop before production:** retain the approved rollback artifact, settings and pending-state plan for any customized installation, then rehearse its own rollback without merging old state; reconfirm the observer contract on each live harness and new host version; validate actual built-in/Codex manual and automatic compaction and the native post-compaction turn. The minimum upstream additions are an owner-authorized active-window result (scope, branch/reset/rewrite revision, event count, uncompressed original UTF-8 bytes excluding separators and readiness), and a same-compaction committed/pending/unavailable audit tied to that revision and any successor ID. Do not open SQLite, inspect unrelated sessions or import restricted SDK bundles to compensate. No change to delivery, warning routing, host policy or live settings is authorized by this report.

See [security review](SECURITY_DELTA_SQLITE.md).

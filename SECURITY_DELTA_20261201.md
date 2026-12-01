# Canonical-storage synchronization security delta

Baseline: existing session-authority and resilience controls in handler.ts,
post_run_check.mjs, and core/resilience/P1-C suites. ASVS v5.0.0 web requirements
are not newly applicable: this is an in-process local hook, not an HTTP service.

Affected controls: A01 session/agent binding and stale-sidecar rejection; A02
owned non-writable canonical ancestors and no live settings mutation; A05
structured SDK calls rather than SQL/shell; A08 identity/inode/cursor fences and
branch rejection; A09 bounded reason-only warnings; A10 missing API, malformed
pages, oversized events, cursor stalls, append races and budget exhaustion fail
closed. A03/A04/A06/A07 inherit the baseline; no dependency/auth/paid resource or
new network surface is introduced.

Source is the reviewed single installed handler delta, not an installed-tree
copy. The isolated synthetic SDK suite covers linear success, identity mismatch,
rotation, SDK failure, nonlinear/branch-summary rejection, invalid/oversized
pages, stalled cursors, final append fence, unsafe directories, symlink stores
and stale bootstrap. It asserts unchanged source database bytes and no stale
sidecar content in every case. Existing legacy suites remain mandatory.

Rollback: retain prior default SHA and revert this source commit through Git;
no installed hook, customer handoff or service is changed by this task.
Host integration and real customer-session execution are deliberately not run.

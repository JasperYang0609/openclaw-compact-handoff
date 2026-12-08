# Optional host repair: cross-provider compaction (OpenClaw 2026.12.3)

If a native chat works but compaction fails with `Requested agent harness … does not support …`, check which provider owns each task. A provider-specific chat runtime should not be asked to summarize on another provider solely because the runtime is registered. Reinstalling the handoff hook or turning off `notifyUser` does not fix the failed summary.

This is an **OpenClaw core source patch**, not a hook update, binary release, or change to any account, threshold, or notification setting. It applies when the stock compactor resolves an independently configured summary model. It keeps the original session for chat and lets the target's runtime policy and credentials handle the summary. It does not implement a native `/compact` command for third-party adapters or certify custom context engines. Locked model selection, recognized CLI aliases, and explicitly configured target runtimes retain their existing policy.

## Apply to matching source only

- Reference: [OpenClaw source `c690870`](https://github.com/openclaw/openclaw/commit/c690870c055d6fa0c7b421b5e95ed207b2f79704). The three files touched by the patch have identical preimages on this public base and the tested 2026.12.3 integration host.
- [Source patch, including its offline regression](openclaw-2026.12.3-cross-provider-compaction.patch). SHA-256: `ffead53cb822a2aa5dcea0361aa86a2afba87d9f540be2bc6df91687b222bcfb`.
- Keep any adapter and other host patches your installation already requires. An upstream checkout alone does not install Claude or enable any provider. Do not edit installed `dist` files.

In a clean, version-controlled **OpenClaw source checkout** with that version's normal toolchain and frozen dependencies installed, set `PATCH` to the absolute path of the downloaded patch, then:

```sh
git apply --check "$PATCH" && git apply "$PATCH"
node scripts/run-vitest.mjs src/agents/embedded-agent-runner/compaction-runtime-context.test.ts
```

If the preimage or tests do not match, stop and review the host version instead of forcing the patch. Build and activate the host with its own release process, keeping the previous artifact available. Installing this repository as a hook pack does **not** apply this patch.

## Verify continuity, not the banner

Use a disposable **no-delivery** session on the original chat model. Seed a made-up decision and a pending task, trigger real compaction (do not pass `maxLines` to `sessions.compact`), and verify a new canonical `compaction` entry contains both. Ask for them again without supplying their values. The reply must come from the original provider/model and the session must retain its runtime selection. Check the original notification policy separately. Do not publish transcripts, credentials, or session identifiers as evidence.

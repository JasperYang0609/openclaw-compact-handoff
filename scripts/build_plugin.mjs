import { build } from "esbuild";
import { mkdir, writeFile, copyFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(await readFile(root + "plugin/package.json", "utf8"));
const manifest = JSON.parse(await readFile(root + "plugin/openclaw.plugin.json", "utf8"));
assert.equal(pkg.version, manifest.version);
const result = await build({
  absWorkingDir: root,
  entryPoints: ["plugin/src/index.mjs"],
  bundle: true,
  write: false,
  target: "node24",
  format: "esm",
  platform: "node",
  external: ["openclaw/plugin-sdk/*"],
  treeShaking: true,
  legalComments: "none",
  charset: "utf8",
  minifySyntax: true,
  logLevel: "silent",
});
const code = result.outputFiles[0].text;
assert.doesNotMatch(
  code,
  /plugin-sdk\/(?:codex-)?session-transcript-runtime|readSessionTranscriptRawDelta|readCachedSessionsStore|node:sqlite|openclaw-agent\.sqlite|loadTranscriptEvents\b|\.jsonl\b|\/Users\//,
);
for (const name of [
  "before_compaction",
  "after_compaction",
  "before_prompt_build",
  "agent_turn_prepare",
  "llm_input",
  "agent_end",
  "message:preprocessed",
  "agent:bootstrap",
  "readSessionTranscriptVisibleMessageDelta",
])
  assert.ok(code.includes(name));
await mkdir(root + "plugin/dist", { recursive: true });
await writeFile(root + "plugin/dist/index.js", code);
await copyFile(root + "LICENSE", root + "plugin/LICENSE");
console.log("PASS managed package " + pkg.version + " (no private reader or raw store)");

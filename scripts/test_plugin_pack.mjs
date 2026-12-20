import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const plugin = fileURLToPath(new URL("../plugin/", import.meta.url));
const names = ["LICENSE", "README.md", "dist/index.js", "openclaw.plugin.json", "package.json"];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function unpack(dir) {
  const options = {
    cwd: plugin,
    encoding: "utf8",
    timeout: 20_000,
    stdio: ["ignore", "pipe", "pipe"],
  };
  const [tarball] = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--ignore-scripts", "--offline", "--json", "--pack-destination", dir],
      options,
    ),
  );
  assert.deepEqual(tarball.files.map((f) => f.path).sort(), names);
  assert.equal(path.basename(tarball.filename), tarball.filename);
  const tgz = path.join(dir, tarball.filename);
  assert.deepEqual(
    execFileSync("tar", ["-tzf", tgz], options).trim().split("\n").sort(),
    names.map((x) => "package/" + x),
  );
  execFileSync("tar", ["-xzf", tgz, "-C", dir], options);
  const base = path.join(dir, "package");
  const read = (file) => fs.readFile(path.join(base, file), "utf8");
  for (const name of names) {
    assert.ok((await fs.lstat(path.join(base, name))).isFile());
    assert.equal(hash(await read(name)), hash(await fs.readFile(path.join(plugin, name))));
  }
  const pkg = JSON.parse(await read("package.json")),
    manifest = JSON.parse(await read("openclaw.plugin.json"));
  assert.equal(pkg.version, manifest.version);
  assert.equal(pkg.name, "openclaw-compact-handoff");
  assert.equal(manifest.id, "compact-handoff");
  assert.deepEqual(manifest.contracts.conversationAccess, ["read"]);
  assert.deepEqual(pkg.openclaw.extensions, ["./dist/index.js"]);
  assert.ok(!pkg.dependencies && !pkg.scripts && !pkg.openclaw.hooks);
  const entry = await read("dist/index.js");
  for (const [, name] of entry.matchAll(
    /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g,
  )) {
    assert.match(
      name,
      /^(?:node:(?:fs(?:\/promises)?|os|crypto|path)|openclaw\/plugin-sdk\/(?:plugin-entry|agent-scope-runtime|runtime-config-snapshot|session-store-runtime|context-engine-transcript-runtime))$/,
    );
  }
  assert.doesNotMatch(
    entry,
    /node:(?:sqlite|http|net|child_process)|\.jsonl|readSessionTranscriptRawDelta|readFileSync\(|\/Users\/|OLD-DO-NOT-USE|FAKE_BANNED_VALUE|\.env\b/,
  );
  execFileSync(process.execPath, ["--check", path.join(base, "dist/index.js")], options);
  return { base, tgz, sha256: hash(await fs.readFile(tgz)) };
}
// Offline registration/denial contract for CI. The separate host gate uses
// the actual installed public SDK, not these no-access module stubs.
async function registrationSmoke(dir, base) {
  const stubs = {
    "plugin-entry": "export const definePluginEntry=x=>x;",
    "agent-scope-runtime": 'export const resolveSessionAgentIdStrict=()=>"sample";',
    "runtime-config-snapshot": "export const getRuntimeConfigSnapshot=()=>null;",
    "session-store-runtime":
      'export const parseSqliteSessionFileMarker=()=>undefined;export const readTranscriptStatsAsync=()=>{throw Error("unexpected")};',
    "context-engine-transcript-runtime":
      'export const readSessionTranscriptVisibleMessageDelta=()=>{throw Error("unexpected")};',
  };
  const stubRoot = path.join(dir, "node_modules/openclaw");
  await fs.mkdir(stubRoot, { recursive: true });
  await fs.writeFile(
    path.join(stubRoot, "package.json"),
    JSON.stringify({ type: "module", exports: { "./plugin-sdk/*": "./*.js" } }),
  );
  for (const [key, content] of Object.entries(stubs))
    await fs.writeFile(path.join(stubRoot, key + ".js"), content);
  const entry = (await import(pathToFileURL(path.join(base, "dist/index.js")))).default;
  const typed = new Map(),
    internal = new Map();
  let reads = 0;
  const config = {
    plugins: {
      entries: { "compact-handoff": { enabled: true, hooks: { allowConversationAccess: false } } },
    },
  };
  const runtime = {
    version: "2026.12.15",
    agent: {
      resolveAgentWorkspaceDir: () => dir,
      session: {
        getSessionEntryAsync: async () => {
          reads++;
          return undefined;
        },
      },
    },
  };
  entry.register({
    config,
    runtime,
    logger: { warn() {} },
    on(name, fn) {
      assert.ok(!typed.has(name));
      typed.set(name, fn);
    },
    registerHook(events, fn) {
      for (const name of events) {
        assert.ok(!internal.has(name));
        internal.set(name, fn);
      }
    },
  });
  assert.deepEqual([...typed.keys()].sort(), [
    "after_compaction",
    "agent_end",
    "agent_turn_prepare",
    "before_compaction",
    "before_prompt_build",
    "llm_input",
  ]);
  assert.deepEqual([...internal.keys()].sort(), ["agent:bootstrap", "message:preprocessed"]);
  const ctx = {
    agentId: "sample",
    sessionKey: "agent:sample:discord:channel:111",
    sessionId: "s",
    runId: "r",
    workspaceDir: dir,
  };
  const trigger = () => typed.get("before_compaction")({ messageCount: 1 }, ctx);
  await trigger();
  assert.equal(reads, 0);
  config.plugins.entries["compact-handoff"].hooks.allowConversationAccess = true;
  await trigger();
  assert.equal(reads, 1);
  runtime.version = "unknown";
  await trigger();
  assert.equal(reads, 1);
  await assert.rejects(fs.stat(path.join(dir, "memory")), { code: "ENOENT" });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "compact-pack-"));
  try {
    const { sha256, base } = await unpack(dir);
    await registrationSmoke(dir, base);
    console.log("PASS inspected five-file standalone package sha256=" + sha256);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

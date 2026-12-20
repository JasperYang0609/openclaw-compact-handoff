// A narrow, local release gate. No live Gateway, provider, network or user state.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
const sdk = process.env.CH_HOST_PACKAGE,
  source = process.env.CH_HOST_TEST_SOURCE;
if (!sdk && !source && process.argv.includes("--if-configured")) {
  console.log(
    "NOT RUN: SQLite host integration needs an isolated local host. Not release evidence.",
  );
  process.exit(0);
}
if (
  !sdk ||
  !source ||
  process.platform !== "darwin" ||
  !process.env.npm_execpath ||
  Number(process.versions.node.split(".")[0]) < 24
) {
  console.error(
    "BLOCKED: requires macOS sandbox-exec, npm, Node 24+, CH_HOST_PACKAGE and CH_HOST_TEST_SOURCE.",
  );
  process.exit(2);
}
const home = await fs.realpath(os.homedir());
const project = await fs.realpath(fileURLToPath(new URL("../", import.meta.url)));
const runtime = await fs.realpath(sdk),
  host = await fs.realpath(source);
for (const folder of [host, runtime]) {
  assert.equal(
    JSON.parse(await fs.readFile(path.join(folder, "package.json"), "utf8")).version,
    "2026.12.15",
  );
}
const loader = await fs.realpath(path.join(host, "node_modules/tsx/dist/loader.mjs"));
const npm = await fs.realpath(process.env.npm_execpath);
const root = await fs.mkdtemp("/private/tmp/ch-synthetic-");
const probe = await fs.mkdtemp("/private/tmp/ch-denied-");
try {
  const bin = path.join(root, "bin");
  await fs.mkdir(bin);
  await fs.symlink(npm, path.join(bin, "npm"));
  const env = {
    PATH: [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
    HOME: root,
    TMPDIR: root,
    OPENCLAW_HOME: root,
    OPENCLAW_STATE_DIR: path.join(root, ".openclaw"),
    OPENCLAW_CONFIG_PATH: path.join(root, "test.json"),
    OPENCLAW_NO_RESPAWN: "1",
    CH_TEST_ROOT: root,
    CH_REAL_HOST: "1",
    CH_ISOLATED: "yes",
    HOST_TEST_SOURCE: host,
    HOST_PACKAGE: runtime,
    TSX_TSCONFIG_PATH: path.join(host, "tsconfig.json"),
    XDG_CONFIG_HOME: root,
    npm_config_offline: "true",
    npm_config_userconfig: path.join(root, ".npmrc"),
    npm_config_cache: path.join(root, "cache"),
    npm_config_audit: "false",
    npm_config_update_notifier: "false",
    TZ: "UTC",
  };
  // The only writable tree is newly allocated. Even an SDK that resolves the
  // wrong store cannot open the operator's state or credentials. No .env cwd.
  const allowed = [
    root,
    project,
    host,
    runtime,
    path.dirname(process.execPath),
    path.dirname(path.dirname(npm)),
    path.dirname(loader),
  ];
  const subpaths = (arr) => arr.map((dir) => `(subpath ${JSON.stringify(dir)})`).join(" ");
  const policy = `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "${root}") (literal "/dev/null"))
    (deny file-read-data ${subpaths(["/Users", home, probe])})(allow file-read-data ${subpaths(allowed)})
    (deny file-read-data (regex #"/\\\\.env($|\\\\.)"))`;
  const sentinel = path.join(probe, "test-only");
  await fs.writeFile(sentinel, "not accessible");
  const preflight = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      policy,
      process.execPath,
      "-e",
      `
    const fs=require('node:fs');for(const fn of [()=>fs.readFileSync(process.argv[1]),()=>fs.writeFileSync(process.argv[1],'denied')]){
      try{fn();process.exit(2)}catch(e){if(!['EPERM','EACCES'].includes(e.code))process.exit(3)}
    }`,
      sentinel,
    ],
    { cwd: root, env, timeout: 10000 },
  );
  assert.equal(preflight.status, 0, "isolation preflight failed");
  assert.equal(await fs.readFile(sentinel, "utf8"), "not accessible");
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      policy,
      process.execPath,
      "--import",
      loader,
      path.join(project, "scripts/test_sqlite_host.mjs"),
    ],
    { cwd: root, env, encoding: "utf8", timeout: 180000, maxBuffer: 2 * 1024 * 1024 },
  );
  for (const line of (result.stdout + "\n" + result.stderr).split("\n")) {
    if (
      /^(?:verified package [\da-f]{64}$|PASS |SQLite only:|scoped deletion \+ readback|FAIL stage=|BLOCKED:|fixture handles closed)/.test(
        line,
      )
    )
      console.log(line.slice(0, 190));
    if (line.includes("checkpoint-incomplete") || line.includes("active-leases"))
      console.warn(
        "NOTICE: fixture and SDK held overlapping temporary database leases; use process exit and scoped cleanup receipts.",
      );
  }
  if (result.status !== 0 || !result.stdout?.includes("scoped deletion + readback 2 of 2")) {
    console.error(
      "BLOCKED: isolated worker failed; no release evidence",
      result.error?.code ?? result.signal ?? result.status,
    );
    process.exitCode = 1;
  }
} finally {
  await fs.rm(probe, { recursive: true, force: true });
  await fs.rm(root, { recursive: true, force: true });
  assert.ok(
    await fs.lstat(root).then(
      () => false,
      (e) => e.code === "ENOENT",
    ),
  );
  console.log("Temporary profile removed and absence verified.");
}

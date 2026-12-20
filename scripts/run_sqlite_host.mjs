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
// A shared host worker pool can start a TypeScript fixture worker through
// dist/infra/runtime-worker-loader.js. Only the prepared test checkout has
// its development loader. Never add it to the operator's installation. Use
// the checkout's *compiled* host for the writer/maintenance process, and the
// installed CLI and public SDK for the separate installation/readback process.
assert.notEqual(host, runtime, "supply an independent, matching installed package");
const scripts = (await fs.readdir(path.join(runtime, "dist"), { recursive: true })).filter((name) =>
  name.endsWith(".js"),
);
assert.ok(
  scripts.includes("infra/runtime-worker-loader.js") &&
    scripts.includes("plugin-sdk/session-store-runtime.js"),
);
for (const file of scripts) {
  const payload = await fs.readFile(path.join(runtime, "dist", file));
  assert.ok(payload.equals(await fs.readFile(path.join(host, "dist", file))), "host dist mismatch");
}
console.log(
  `PASS ${scripts.length} installed JS files matched compiled host fixture; no global SDK alias`,
);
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
    ["-p", policy, process.execPath, path.join(project, "scripts/test_sqlite_host.mjs")],
    {
      cwd: root,
      env: { ...env, HOST_PACKAGE: host },
      encoding: "utf8",
      timeout: 180000,
      maxBuffer: 2 * 1024 * 1024,
    },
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
  } else {
    // The CLI's spawn broker uses a private Unix socket. No external network,
    // operator state, user config or other sockets enter the install fixture.
    const dir = path.join(root, "public");
    await fs.mkdir(dir, { mode: 0o700 });
    const cliEnv = {
      ...env,
      HOME: dir,
      OPENCLAW_HOME: dir,
      TMPDIR: dir,
      XDG_CONFIG_HOME: dir,
      CH_TEST_ROOT: dir,
      OPENCLAW_CONFIG_PATH: path.join(dir, "test.json"),
      OPENCLAW_STATE_DIR: path.join(dir, ".openclaw"),
      npm_config_cache: path.join(dir, "cache"),
      npm_config_userconfig: path.join(dir, ".npmrc"),
    };
    // The Git installer may prefer the npm shipped with its Node binary
    // over npm_execpath. Only the CLI fixture needs that package, read-only.
    const nodeNpm = path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm");
    const npmDir = await fs.realpath(nodeNpm).catch((err) => {
      if (err.code !== "ENOENT") throw err;
    });
    if (npmDir) {
      assert.equal(npmDir, nodeNpm);
      assert.equal(
        JSON.parse(await fs.readFile(path.join(npmDir, "package.json"), "utf8")).name,
        "npm",
      );
    }
    const cliPolicy =
      policy +
      (npmDir ? `(allow file-read-data (subpath ${JSON.stringify(npmDir)}))` : "") +
      `(allow network* (local unix-socket (subpath "${dir}")) (remote unix-socket (subpath "${dir}")))`;
    const install = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-p", cliPolicy, process.execPath, path.join(project, "scripts/test_public_profile.mjs")],
      { cwd: dir, env: cliEnv, encoding: "utf8", timeout: 180000, maxBuffer: 2 * 1024 * 1024 },
    );
    for (const line of ((install.stdout ?? "") + "\n" + (install.stderr ?? "")).split("\n"))
      if (/^(?:verified package [\da-f]{64}$|PASS |FAIL stage=)/.test(line))
        console.log(line.slice(0, 190));
    const wanted = result.stdout.match(/verified package [\da-f]{64}/)?.[0];
    if (
      install.status !== 0 ||
      !wanted ||
      !install.stdout?.includes(wanted) ||
      !install.stdout?.includes("PASS tracked Git update preview") ||
      !install.stdout?.includes("PASS synthetic accounting:") ||
      !install.stdout?.includes("PASS installed non-engine observer:") ||
      !install.stdout?.includes("PASS migrated session deletion and readback 1 of 1")
    ) {
      console.error(
        "BLOCKED: isolated public installation or replay failed",
        install.error?.code ?? install.signal ?? install.status,
      );
      process.exitCode = 1;
    }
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

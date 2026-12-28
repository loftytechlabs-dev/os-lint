import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(process.cwd());
const cliEntry = join(repoRoot, "dist", "cli.js");

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeProject(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function quoteWinCmdArg(arg) {
  if (arg === "") return '""';
  if (!/[ \t"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function runBin(binPath, args, cwd) {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath)) {
    const cmdLine = [binPath, ...args].map(quoteWinCmdArg).join(" ");
    return spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${cmdLine}"`], {
      cwd,
      encoding: "utf8",
      windowsVerbatimArguments: true,
    });
  }
  return spawnSync(binPath, args, {
    cwd,
    encoding: "utf8",
  });
}

function runNpm(args, cwd, extraOpts = {}) {
  if (process.platform === "win32") {
    const cmdLine = ["npm.cmd", ...args].map(quoteWinCmdArg).join(" ");
    const res = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${cmdLine}"`], {
      cwd,
      encoding: "utf8",
      windowsVerbatimArguments: true,
      ...extraOpts,
    });
    if (res.status !== 0) {
      throw new Error(`npm failed (${res.status}): ${res.stderr}`);
    }
    return res.stdout ?? "";
  }
  return execFileSync("npm", args, {
    cwd,
    encoding: "utf8",
    ...extraOpts,
  });
}

function runNodeCli(args, cwd) {
  return spawnSync(process.execPath, [cliEntry, ...args], {
    cwd,
    encoding: "utf8",
  });
}

function verifySuite(label, invoker) {
  console.log(`Running smoke suite (${label})...`);

  // 1. Clean project -> exit 0
  const cleanDir = makeTempDir("os-lint-smoke-clean-");
  try {
    writeProject(cleanDir, {
      "package.json": JSON.stringify({
        name: "clean-app",
        scripts: { build: "cross-env NODE_ENV=production node build.js" },
      }),
      "build.js": "console.log('ok');\n",
    });
    const res = invoker(["--json"], cleanDir);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.status, "passed");
  } finally {
    rmSync(cleanDir, { recursive: true, force: true });
  }

  // 2. Broken project -> exit 1 & valid JSON
  const brokenDir = makeTempDir("os-lint-smoke-broken-");
  try {
    writeProject(brokenDir, {
      "package.json": JSON.stringify({
        name: "broken-app",
        scripts: { build: "NODE_ENV=production rm -rf dist" },
      }),
    });
    const res = invoker(["--json"], brokenDir);
    assert.equal(res.status, 1, `Expected exit 1, got ${res.status}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.status, "failed");
    assert.ok(parsed.summary.errors >= 2);
  } finally {
    rmSync(brokenDir, { recursive: true, force: true });
  }

  // 3. Invalid usage -> exit 2
  const invalidRes = invoker(["--not-a-valid-flag"], repoRoot);
  assert.equal(invalidRes.status, 2, `Expected exit 2, got ${invalidRes.status}`);

  // 4. Warning-only -> exit 0 default, exit 1 strict
  const warnDir = makeTempDir("os-lint-smoke-warn-");
  try {
    writeProject(warnDir, {
      "package.json": JSON.stringify({
        name: "warn-app",
        scripts: { dev: "echo $HOME" },
      }),
    });
    const normalRes = invoker([], warnDir);
    assert.equal(normalRes.status, 0, `Expected exit 0 for warning-only, got ${normalRes.status}`);

    const strictRes = invoker(["--strict"], warnDir);
    assert.equal(strictRes.status, 1, `Expected exit 1 for --strict warning-only, got ${strictRes.status}`);
  } finally {
    rmSync(warnDir, { recursive: true, force: true });
  }

  // 5. Paths containing spaces + ignore patterns
  const spaceRoot = makeTempDir("os-lint-smoke space-");
  try {
    const projectWithSpaces = join(spaceRoot, "my project");
    writeProject(projectWithSpaces, {
      "package.json": JSON.stringify({
        name: "space-app",
        scripts: { start: "node index.js" },
      }),
      "ignored folder/bad.js": "require('./MissingFile');\n",
      "ignored folder/missingfile.js": "module.exports = {};\n",
      "index.js": "console.log('hi');\n",
    });
    const res = invoker(["--cwd", projectWithSpaces, "--ignore", "ignored folder/**", "--strict", "--json"], spaceRoot);
    assert.equal(res.status, 0, `Expected exit 0 with ignore, got ${res.status}: ${res.stdout} ${res.stderr}`);
  } finally {
    rmSync(spaceRoot, { recursive: true, force: true });
  }
}

assert.ok(existsSync(cliEntry), `Compiled CLI not found at ${cliEntry}. Run npm run build first.`);
verifySuite("compiled dist/cli.js", runNodeCli);

// 6. Pack tarball, install into isolated temporary project, and run actual executable / Windows shim
const packDir = makeTempDir("os-lint-smoke-pack-");
const consumerDir = makeTempDir("os-lint-smoke-consumer-");
try {
  const packOut = String(runNpm(["pack", "--pack-destination", packDir], repoRoot)).trim();
  const tgzName = packOut.split(/\r?\n/).filter(Boolean).pop();
  assert.ok(tgzName, "npm pack did not output tarball filename");
  const tgzPath = join(packDir, tgzName);

  writeProject(consumerDir, {
    "package.json": JSON.stringify({ name: "consumer-test", private: true }),
  });

  runNpm(["install", "--no-save", tgzPath], consumerDir, { stdio: "pipe" });

  const installedBin = join(
    consumerDir,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "os-lint.cmd" : "os-lint"
  );
  assert.ok(existsSync(installedBin), `Installed CLI binary not found at ${installedBin}`);

  verifySuite("installed npm tarball executable", (args, cwd) => runBin(installedBin, args, cwd));
  console.log("All smoke tests passed.");
} finally {
  rmSync(packDir, { recursive: true, force: true });
  rmSync(consumerDir, { recursive: true, force: true });
}

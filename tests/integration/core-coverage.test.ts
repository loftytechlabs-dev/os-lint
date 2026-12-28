import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runCli } from "../../src/cli.js";
import { ConfigValidationError, scan } from "../../src/index.js";
import { matchGlob, matchSegmentGlob } from "../../src/utils/glob.js";
import { createTempProject } from "../helpers/tempdir.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

function createCaptureIo() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      stdout: (t: string) => stdout.push(t),
      stderr: (t: string) => stderr.push(t),
    },
    getStdout: () => stdout.join("\n"),
    getStderr: () => stderr.join("\n"),
  };
}

describe("core edge cases and CLI error/output modes", () => {
  it("handles non-existent cwd and file-as-cwd as incomplete scans", async () => {
    const vfs = new VirtualFileSystem("/proj", { "file.txt": "hello" });

    const missing = await scan({ cwd: "/does/not/exist", fs: vfs });
    assert.equal(missing.status, "incomplete");
    assert.ok(missing.issues.some((i) => i.fatal));

    const fileAsCwd = await scan({ cwd: "/proj/file.txt", fs: vfs });
    assert.equal(fileAsCwd.status, "incomplete");
    assert.ok(fileAsCwd.issues.some((i) => i.fatal));
  });

  it("handles invalid UTF-8 files and file read permission errors", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "src/bad-utf8.ts": Buffer.from([0xff, 0xfe, 0xfd, 0x41]),
      "src/ok.ts": "export const ok = 1;",
    });
    vfs.addFile("src/secret.ts", "export const s = 1;", { readErrorCode: "EACCES" });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    assert.equal(res.status, "incomplete");
    assert.ok(res.issues.some((i) => i.code === "INVALID_ENCODING" && i.path === "src/bad-utf8.ts"));
    assert.ok(res.issues.some((i) => i.code === "PERMISSION_ERROR" && i.path === "src/secret.ts"));
  });

  it("validates all oslint.config.json error branches", async () => {
    const cases = [
      "{ not json",
      "[]",
      JSON.stringify({ platforms: [] }),
      JSON.stringify({ platforms: ["solaris"] }),
      JSON.stringify({ strict: "yes" }),
      JSON.stringify({ maxPathLength: 0 }),
      JSON.stringify({ windowsRoot: "" }),
      JSON.stringify({ ignore: [123] }),
      JSON.stringify({ maxFileSizeBytes: 10 }),
      JSON.stringify({ rules: [] }),
      JSON.stringify({ rules: { "no-inline-env": "fatal" } }),
    ];

    for (const content of cases) {
      const vfs = new VirtualFileSystem("/proj", { "oslint.config.json": content });
      await assert.rejects(
        () => scan({ cwd: vfs.getRootPath(), fs: vfs }),
        ConfigValidationError
      );
    }
  });

  it("supports glob character classes, question marks, and anchored paths", () => {
    assert.equal(matchSegmentGlob("file-[ab]?.ts", "file-a1.ts"), true);
    assert.equal(matchSegmentGlob("file-[!a]?.ts", "file-a1.ts"), false);
    assert.equal(matchSegmentGlob("file-[!a]?.ts", "file-b1.ts"), true);
    assert.equal(matchGlob("a/**/c.ts", "a/c.ts"), true);
    assert.equal(matchGlob("a/**/c.ts", "a/x/y/c.ts"), true);
    assert.equal(matchGlob("dist/**", "dist/bundle.js"), true);
  });

  it("covers CLI JSON error modes, --rule, --max-path, --windows-root, --verbose, --quiet", async () => {
    const tmp = createTempProject({
      "package.json": JSON.stringify({
        name: "cli-modes",
        scripts: { build: "NODE_ENV=prod node a.js" },
      }),
      "a.js": "console.log('ok');\n",
    });

    try {
      // --list-rules --json and --explain --json
      const lr = createCaptureIo();
      assert.equal(await runCli(["--list-rules", "--json"], lr.io), 0);
      assert.ok(Array.isArray(JSON.parse(lr.getStdout()).rules));

      const ex = createCaptureIo();
      assert.equal(await runCli(["--explain", "no-inline-env", "--json"], ex.io), 0);
      assert.equal(JSON.parse(ex.getStdout()).rule.id, "no-inline-env");

      const exErr = createCaptureIo();
      assert.equal(await runCli(["--explain", "missing", "--json"], exErr.io), 2);
      assert.equal(JSON.parse(exErr.getStdout()).error.code, "UNKNOWN_RULE");

      // --rule off disables error
      const ruleOff = createCaptureIo();
      assert.equal(
        await runCli(
          [tmp.dir, "--rule", "no-inline-env=off", "--max-path", "200", "--windows-root", "C:\\App", "--verbose"],
          ruleOff.io
        ),
        0
      );
      assert.ok(ruleOff.getStdout().includes("Rule Execution Timings"));

      // --quiet mode on clean result
      const quietClean = createCaptureIo();
      assert.equal(
        await runCli([tmp.dir, "--rule", "no-inline-env=off", "--quiet"], quietClean.io),
        0
      );
      assert.equal(quietClean.getStdout(), "");

      // Invalid CLI usage in --json mode
      const badUsage = createCaptureIo();
      assert.equal(await runCli(["--json", "--max-path", "abc"], badUsage.io), 2);
      assert.equal(JSON.parse(badUsage.getStdout()).error.code, "INVALID_USAGE");

      const bothCwd = createCaptureIo();
      assert.equal(await runCli([tmp.dir, "--cwd", tmp.dir], bothCwd.io), 2);
    } finally {
      tmp.cleanup();
    }
  });
});

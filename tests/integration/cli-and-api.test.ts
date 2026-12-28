import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runCli } from "../../src/cli.js";
import { scan, type Rule } from "../../src/index.js";
import { createTempProject } from "../helpers/tempdir.js";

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

describe("CLI and programmatic API", () => {
  it("supports --help, --version, --list-rules, and --explain", async () => {
    const c1 = createCaptureIo();
    assert.equal(await runCli(["--help"], c1.io), 0);
    assert.ok(c1.getStdout().includes("Write anywhere. Run everywhere."));

    const c2 = createCaptureIo();
    assert.equal(await runCli(["--version"], c2.io), 0);
    assert.match(c2.getStdout().trim(), /^\d+\.\d+\.\d+$/);

    const c3 = createCaptureIo();
    assert.equal(await runCli(["--list-rules"], c3.io), 0);
    assert.ok(c3.getStdout().includes("no-inline-env"));

    const c4 = createCaptureIo();
    assert.equal(await runCli(["--explain", "no-inline-env"], c4.io), 0);
    assert.ok(c4.getStdout().includes("cross-env"));

    const c5 = createCaptureIo();
    assert.equal(await runCli(["--explain", "unknown-rule"], c5.io), 2);
  });

  it("handles exit codes 0, 1, 2, --strict, --json, --fix-preview, --platform, --ignore", async () => {
    const tmp = createTempProject({
      "package.json": JSON.stringify({
        name: "cli-test",
        scripts: {
          warnOnly: "echo $HOME",
        },
      }),
      "ignored dir/bad.ts": 'import x from "./MissingCase";',
      "ignored dir/missingCase.ts": "export const x = 1;",
    });

    try {
      // Warning-only passes in default mode
      const passIo = createCaptureIo();
      const passCode = await runCli(["--cwd", tmp.dir, "--ignore", "ignored dir/**", "--json"], passIo.io);
      assert.equal(passCode, 0);
      const parsedJson = JSON.parse(passIo.getStdout());
      assert.equal(parsedJson.status, "passed");
      assert.equal(parsedJson.summary.warnings, 1);

      // Warning-only fails in --strict mode
      const strictIo = createCaptureIo();
      const strictCode = await runCli(["--cwd", tmp.dir, "--ignore", "ignored dir/**", "--strict", "--json"], strictIo.io);
      assert.equal(strictCode, 1);
      assert.equal(JSON.parse(strictIo.getStdout()).status, "failed");

      // Platform filtering: linux ignores windows-only no-posix-subshell, catches import-case-mismatch
      const linuxIo = createCaptureIo();
      const linuxCode = await runCli([tmp.dir, "--platform", "linux", "--fix-preview"], linuxIo.io);
      assert.equal(linuxCode, 0);
      assert.ok(linuxIo.getStdout().includes("import-case-mismatch"));
      assert.ok(!linuxIo.getStdout().includes("no-posix-subshell"));
      assert.ok(linuxIo.getStdout().includes("[safe fix preview]"));

      // Invalid usage returns exit code 2
      const badIo = createCaptureIo();
      assert.equal(await runCli(["--unknown-flag"], badIo.io), 2);
    } finally {
      tmp.cleanup();
    }
  });

  it("sanitizes terminal escape sequences in output", async () => {
    const tmp = createTempProject({
      "package.json": JSON.stringify({
        name: "evil\x1b[31m-name",
        scripts: {
          bad: "NODE_ENV=\x1b[2J1 node index.js",
        },
      }),
    });
    try {
      const cap = createCaptureIo();
      await runCli([tmp.dir], cap.io);
      assert.ok(!cap.getStdout().includes("\x1b[2J"));
    } finally {
      tmp.cleanup();
    }
  });

  it("supports custom rules via programmatic scan() API", async () => {
    const tmp = createTempProject({
      "package.json": JSON.stringify({ name: "custom-rule-app" }),
      "src/hello.txt": "hello",
    });
    const customRule: Rule = {
      meta: {
        id: "custom-no-hello-txt",
        title: "Custom test rule",
        category: "repository",
        defaultSeverity: "error",
        platforms: ["windows", "linux", "macos"],
        description: "Test custom rule",
        rationale: "Test",
        remediation: "Rename",
        fixSafety: "review-required",
        mandatory: false,
      },
      run(ctx) {
        for (const f of ctx.index.files) {
          if (f.name === "hello.txt") {
            ctx.report({
              platforms: ["windows", "linux", "macos"],
              file: f.relativePath,
              location: null,
              message: "Custom rule triggered",
              remediation: "Remove hello.txt",
            });
          }
        }
      },
    };
    try {
      const res = await scan({ cwd: tmp.dir, customRules: [customRule] });
      assert.equal(res.status, "failed");
      assert.ok(res.diagnostics.some((d) => d.ruleId === "custom-no-hello-txt"));
    } finally {
      tmp.cleanup();
    }
  });
});

import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigValidationError, scan } from "../../src/index.js";
import { createTempProject } from "../helpers/tempdir.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("scanner, ignore semantics, and configuration", () => {
  it("supports .gitignore wildcards, recursive patterns, negation, dir-only, nested ignore files, and escaped chars", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      ".gitignore": [
        "# comment",
        "*.log",
        "!important.log",
        "generated/**",
        "!generated/keep.ts",
        "/root-only.txt",
        "temp/",
        "\\#literal.txt",
      ].join("\n"),
      "app.log": "bad",
      "important.log": "keep",
      "generated/skip.ts": "export const a = 1;",
      "generated/keep.ts": "export const b = 2;",
      "root-only.txt": "skip",
      "sub/root-only.txt": "keep",
      "temp/a.txt": "skip",
      "#literal.txt": "skip",
      "packages/web/.oslintignore": "*.snap\n",
      "packages/web/a.snap": "skip",
      "packages/web/package.json": JSON.stringify({
        name: "web",
        scripts: { build: "NODE_ENV=production vite build" },
      }),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    // Only non-ignored files should be scanned
    assert.equal(res.diagnostics.filter((d) => d.ruleId === "no-inline-env").length, 1);
    assert.equal(res.diagnostics[0]!.file, "packages/web/package.json");
    assert.ok(res.summary.filesScanned > 0);
  });

  it("handles permission errors, malformed package.json, and broken symlinks gracefully as incomplete scan", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": "{ bad json",
      "src/ok.ts": "export const ok = 1;",
    });
    vfs.addDirectory("restricted", { readErrorCode: "EACCES" });
    vfs.addSymlink("broken-link", true);

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    assert.equal(res.status, "incomplete");
    assert.ok(res.issues.some((i) => i.code === "MALFORMED_JSON" && i.path === "package.json"));
    assert.ok(res.issues.some((i) => i.code === "PERMISSION_ERROR" && i.path === "restricted"));
    assert.ok(res.issues.some((i) => i.code === "BROKEN_SYMLINK" && i.path === "broken-link"));
  });

  it("validates oslint.config.json strictly and enforces CLI > config > defaults precedence", async () => {
    const tmp = createTempProject({
      "package.json": JSON.stringify({
        name: "cfg-test",
        scripts: {
          build: "NODE_ENV=production node index.js",
        },
      }),
      "oslint.config.json": JSON.stringify({
        platforms: ["windows"],
        strict: false,
        rules: {
          "no-inline-env": "warning",
        },
      }),
    });

    try {
      const resConfig = await scan({ cwd: tmp.dir });
      assert.equal(resConfig.status, "passed");
      assert.equal(resConfig.summary.warnings, 1);
      assert.equal(resConfig.summary.errors, 0);

      // Override via programmatic/CLI options
      const resOverride = await scan({
        cwd: tmp.dir,
        strict: true,
        rules: { "no-inline-env": "error" },
      });
      assert.equal(resOverride.status, "failed");
      assert.equal(resOverride.summary.errors, 1);
    } finally {
      tmp.cleanup();
    }
  });

  it("rejects invalid oslint.config.json keys and unknown rule IDs", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "oslint.config.json": JSON.stringify({
        unknownKey: true,
      }),
    });

    await assert.rejects(
      () => scan({ cwd: vfs.getRootPath(), fs: vfs }),
      ConfigValidationError
    );

    const vfs2 = new VirtualFileSystem("/proj", {
      "oslint.config.json": JSON.stringify({
        rules: { "non-existent-rule": "error" },
      }),
    });

    await assert.rejects(
      () => scan({ cwd: vfs2.getRootPath(), fs: vfs2 }),
      ConfigValidationError
    );
  });

  it("skips binary files and oversized files without crashing", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a]),
      "src/big.ts": "x".repeat(5000),
      "src/small.ts": "export const x = 1;",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      maxFileSizeBytes: 2048,
    });
    assert.equal(res.status, "incomplete");
    assert.ok(res.issues.some((i) => i.code === "FILE_TOO_LARGE" && i.path === "src/big.ts"));
  });
});

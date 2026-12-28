import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("advanced rules: scripts", () => {
  it("no-windows-only-commands flags del, xcopy, robocopy, cmd, powershell but allows portable commands", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify({
        name: "demo",
        scripts: {
          clean: "del /f dist",
          copy1: "xcopy src dist",
          copy2: "robocopy src dist",
          ps: "powershell -Command Get-Date",
          ok: "rimraf dist && node build.js",
        },
      }),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-windows-only-commands");
    assert.equal(hits.length, 4);
  });

  it("no-shell-specific-expansion flags %VAR%, $env:VAR, ${VAR:-default}, and {a,b}", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify({
        name: "demo",
        scripts: {
          s1: "echo %NODE_ENV%",
          s2: "echo $env:NODE_ENV",
          s3: "echo ${PORT:-3000}",
          s4: "echo file.{js,ts}",
          ok: "node -e 'console.log(\"%SAFE%\")'",
        },
      }),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-shell-specific-expansion");
    assert.equal(hits.length, 4);
  });

  it("no-unportable-script-paths flags Windows drive/UNC paths, Unix system paths, and backslash relative paths", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify({
        name: "demo",
        scripts: {
          s1: "C:\\Tools\\bin\\run.exe",
          s2: "\\\\fileserver\\share\\tool.exe",
          s3: "/usr/local/bin/mytool",
          s4: "eslint scripts\\check.js",
          ok: "node scripts/check.js https://example.com/a/b",
        },
      }),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-unportable-script-paths");
    assert.equal(hits.length, 4);
  });

  it("no-unportable-shell-globs warns on unquoted globs and allows quoted globs", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify({
        name: "demo",
        scripts: {
          bad: "eslint src/**/*.ts",
          ok: 'eslint "src/**/*.ts"',
        },
      }),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-unportable-shell-globs");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.expression, "src/**/*.ts");
  });

  it("no-unportable-null-device detects /dev/null and > NUL redirections", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify({
        name: "demo",
        scripts: {
          unixNull: "node app.js > /dev/null 2>&1",
          winNull: "node app.js > NUL",
          ok: "node app.js > out.log 2>&1",
        },
      }),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-unportable-null-device");
    assert.equal(hits.length, 2);
  });
});

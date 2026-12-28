import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("advanced rules: JS/TS code", () => {
  it("flags unguarded hardcoded paths, manual separators, temp/home dirs, platform binaries, and child_process issues", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "src/unsafe.ts": [
        'const p1 = "/Users/alice/workspace/data.json";',
        'const p2 = "C:\\\\Users\\\\bob\\\\file.txt";',
        'const joined = __dirname + "/config.json";',
        'const tpl = `${process.cwd()}/out`;',
        'const parts = filePath.split("/");',
        'const tmp = "/tmp/my-cache";',
        'const home = process.env.HOME;',
        'const tilde = readFileSync("~/.npmrc");',
        'execSync("cmd.exe /c dir");',
        'execSync("NODE_ENV=production node script.js");',
        'spawn("npm", ["test"]);',
      ].join("\n"),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const byRule = (id: string) => res.diagnostics.filter((d) => d.ruleId === id);

    assert.equal(byRule("no-hardcoded-absolute-paths").length, 2);
    assert.equal(byRule("no-manual-path-separators").length, 3);
    assert.equal(byRule("no-hardcoded-temp-directory").length, 1);
    assert.equal(byRule("no-hardcoded-home-directory").length, 2);
    assert.equal(byRule("no-platform-specific-executable").length, 1);
    assert.equal(byRule("no-unportable-child-process").length, 2);
  });

  it("respects platform guards, fallbacks, and comments to avoid false positives", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "src/safe.ts": [
        '// const comment = "/Users/alice/secret";',
        'const home = process.env.HOME || process.env.USERPROFILE || os.homedir();',
        'const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";',
        'if (process.platform === "win32") {',
        '  execSync("cmd.exe /c ver");',
        '  const winTmp = "C:\\\\Windows\\\\Temp\\\\app";',
        '} else {',
        '  execSync("/bin/sh -c true");',
        '}',
        'spawn("npm", ["test"], { shell: true });',
      ].join("\n"),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const codeRules = new Set([
      "no-hardcoded-absolute-paths",
      "no-manual-path-separators",
      "no-hardcoded-temp-directory",
      "no-hardcoded-home-directory",
      "no-platform-specific-executable",
      "no-unportable-child-process",
    ]);
    const hits = res.diagnostics.filter((d) => codeRules.has(d.ruleId));
    assert.equal(hits.length, 0);
  });
});

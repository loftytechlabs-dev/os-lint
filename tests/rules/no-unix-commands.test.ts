import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

function scanPkg(scripts: Record<string, string>) {
  const vfs = new VirtualFileSystem("/proj", {
    "package.json": JSON.stringify({ name: "demo", scripts }, null, 2),
  });
  return scan({
    cwd: vfs.getRootPath(),
    fs: vfs,
    rules: {
      "no-inline-env": "off",
      "no-posix-subshell": "off",
    },
  });
}

describe("rule: no-unix-commands", () => {
  it("flags all mandatory Unix commands in executable positions", async () => {
    const res = await scanPkg({
      s1: "rm -rf dist",
      s2: "cp a.txt b.txt",
      s3: "mv a.txt b.txt",
      s4: "mkdir -p dist/sub",
      s5: "touch .ready",
      s6: "export FOO=1",
      s7: "cat README.md",
      s8: "chmod +x bin/cli.js",
      s9: "chown root:root file",
      s10: "ln -s target link",
      s11: "sed -i 's/a/b/g' file.txt",
      s12: "awk '{print $1}' data.txt",
      s13: "grep -rn TODO src",
    });

    assert.equal(res.diagnostics.length, 13);
    assert.ok(res.diagnostics.every((d) => d.ruleId === "no-unix-commands"));
    assert.ok(res.diagnostics.every((d) => d.severity === "error"));
  });

  it("handles chained commands, quoted paths, and env prefixes", async () => {
    const res = await scanPkg({
      chained: 'NODE_ENV=prod rm -rf "my dist" && /bin/cp "a b.txt" "c d.txt"',
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-unix-commands");
    assert.equal(hits.length, 2);
  });

  it("does not flag command names inside strings, arguments, filenames, or comments", async () => {
    const res = await scanPkg({
      safe1: 'echo "rm -rf is dangerous"',
      safe2: "node scripts/rm-dist.js --grep=false",
      safe3: "node app.js # rm -rf comment",
      safe4: "mkdir dist",
      safe5: "rimraf dist && node build.js",
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-unix-commands");
    assert.equal(hits.length, 0);
  });
});

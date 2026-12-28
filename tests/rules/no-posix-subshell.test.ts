import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

function scanPkg(pkg: Record<string, unknown>) {
  const vfs = new VirtualFileSystem("/proj", {
    "package.json": JSON.stringify(pkg, null, 2),
  });
  return scan({
    cwd: vfs.getRootPath(),
    fs: vfs,
    rules: {
      "no-inline-env": "off",
      "no-unix-commands": "off",
    },
  });
}

describe("rule: no-posix-subshell", () => {
  it("flags command substitution, backticks, braced/unbraced variables, and subshells", async () => {
    const res = await scanPkg({
      name: "demo",
      scripts: {
        sub: "echo $(date +%Y)",
        tick: "echo `pwd`",
        braced: "echo ${NODE_ENV}",
        home: "node $HOME/tool.js",
        pwd: "node $PWD/tool.js",
        group: "(node a.js && node b.js)",
        redir: "node a.js &> out.log",
      },
    });

    const hits = res.diagnostics.filter((d) => d.ruleId === "no-posix-subshell");
    assert.ok(hits.length >= 7);
    assert.ok(hits.every((d) => d.severity === "warning"));
  });

  it("does not flag portable &&, ||, |, 2>&1, or single-quoted strings", async () => {
    const res = await scanPkg({
      name: "demo",
      scripts: {
        chain: "node a.js && node b.js || node c.js",
        pipe: "node a.js | node b.js > out.log 2>&1",
        quoted: "node -e 'console.log(\"$HOME ${PWD} $(date)\")'",
      },
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-posix-subshell");
    assert.equal(hits.length, 0);
  });

  it("adjusts guidance when config.script-shell is set to bash", async () => {
    const res = await scanPkg({
      name: "demo",
      config: { "script-shell": "/bin/bash" },
      scripts: {
        build: "echo $HOME",
      },
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-posix-subshell");
    assert.equal(hits.length, 1);
    assert.ok(hits[0]!.message.includes("configured shell"));
  });
});

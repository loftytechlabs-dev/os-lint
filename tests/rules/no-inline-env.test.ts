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
      "no-unix-commands": "off",
      "no-posix-subshell": "off",
    },
  });
}

describe("rule: no-inline-env", () => {
  it("flags standard POSIX inline environment assignments with exact locations", async () => {
    const res = await scanPkg({
      build: "NODE_ENV=production vite build",
      start: "PORT=3000 node server.js",
      multi: "FOO=1 BAR=2 node app.js",
    });

    const hits = res.diagnostics.filter((d) => d.ruleId === "no-inline-env");
    assert.equal(hits.length, 3);
    assert.ok(hits.every((d) => d.severity === "error"));
    assert.deepEqual(hits[0]!.platforms, ["windows"]);
    assert.equal(hits[0]!.location?.line, 4);
    assert.equal(hits[0]!.location?.column, 15);
    assert.equal(hits[0]!.suggestion, "cross-env NODE_ENV=production vite build");
    assert.equal(hits[2]!.suggestion, "cross-env FOO=1 BAR=2 node app.js");
  });

  it("flags inline assignments after command separators", async () => {
    const res = await scanPkg({
      ci: "npm test && NODE_ENV=production vite build; DEBUG=app node server.js",
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-inline-env");
    assert.equal(hits.length, 2);
    assert.ok(hits[0]!.expression?.includes("NODE_ENV=production"));
    assert.ok(hits[1]!.expression?.includes("DEBUG=app"));
  });

  it("does not flag cross-env, quoted strings, or CLI flags with =", async () => {
    const res = await scanPkg({
      build: "cross-env NODE_ENV=production vite build",
      echoTest: 'echo "NODE_ENV=production"',
      singleQuoted: "echo 'FOO=bar'",
      cliFlag: "node app.js --config=production --port=3000",
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "no-inline-env");
    assert.equal(hits.length, 0);
  });
});

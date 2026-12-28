import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("advanced rules: repository and configuration", () => {
  it("shebang-crlf flags CRLF shebangs and ignores LF shebangs", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "bin/bad.js": "#!/usr/bin/env node\r\nconsole.log(1);\r\n",
      "bin/good.js": "#!/usr/bin/env node\nconsole.log(1);\n",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      rules: { "missing-executable-bit": "off" },
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "shebang-crlf");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.file, "bin/bad.js");
    assert.equal(hits[0]!.severity, "error");
  });

  it("missing-executable-bit flags bin targets and shebang scripts lacking +x", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify({
        name: "cli-pkg",
        bin: {
          mycli: "./bin/cli.js",
        },
      }),
    });
    vfs.addFile("bin/cli.js", "#!/usr/bin/env node\nconsole.log('cli');\n", { mode: 0o644 });
    vfs.addFile("bin/ok.sh", "#!/bin/sh\necho ok\n", { mode: 0o755 });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "missing-executable-bit");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.file, "bin/cli.js");
  });

  it("symlink-portability warns about repository symlinks", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "README.md": "hello",
    });
    vfs.addSymlink("docs-link", false);

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "symlink-portability");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.file, "docs-link");
  });

  it("platform-specific-dependency flags OS-locked deps in dependencies/devDependencies and os field, ignoring optionalDependencies", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "package.json": JSON.stringify(
        {
          name: "dep-app",
          os: ["darwin", "linux"],
          dependencies: {
            fsevents: "^2.3.3",
          },
          optionalDependencies: {
            winreg: "^1.2.4",
          },
        },
        null,
        2
      ),
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "platform-specific-dependency");
    assert.equal(hits.length, 2);
    assert.ok(hits.some((h) => h.expression?.includes("fsevents")));
    assert.ok(hits.some((h) => h.expression?.includes("darwin")));
    assert.ok(!hits.some((h) => h.expression?.includes("winreg")));
  });
});

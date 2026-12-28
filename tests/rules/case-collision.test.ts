import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("rule: case-collision", () => {
  it("flags files and directories in the same parent differing only by case", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "src/components/Header.tsx": "export const A = 1;",
      "src/components/header.tsx": "export const B = 2;",
      "src/Components/Button.tsx": "export const C = 3;",
      "src/other/Header.tsx": "export const D = 4;",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
    });

    const hits = res.diagnostics.filter((d) => d.ruleId === "case-collision");
    assert.equal(hits.length, 2);
    assert.ok(hits.some((h) => h.file === "src/components/" && h.expression?.includes("Header.tsx")));
    assert.ok(hits.some((h) => h.file === "src/" && h.expression?.includes("Components")));
  });

  it("handles Unicode NFC/NFD normalization collisions", async () => {
    const nfc = "caf\u00e9.ts";
    const nfd = "cafe\u0301.ts";
    const vfs = new VirtualFileSystem("/proj", {
      [`src/${nfc}`]: "export const a = 1;",
      [`src/${nfd}`]: "export const b = 2;",
    });

    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "case-collision");
    assert.equal(hits.length, 1);
  });

  it("does not flag identically named files in different directories", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "src/a/index.ts": "export {};",
      "src/b/index.ts": "export {};",
    });
    const res = await scan({ cwd: vfs.getRootPath(), fs: vfs });
    const hits = res.diagnostics.filter((d) => d.ruleId === "case-collision");
    assert.equal(hits.length, 0);
  });
});

import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("rule: long-windows-path", () => {
  it("estimates path length using configured windowsRoot in UTF-16 code units", async () => {
    const nested = "a".repeat(215);
    const vfs = new VirtualFileSystem("/very/long/macos/path/that/should/not/matter", {
      [`src/${nested}/file.ts`]: "export const x = 1;",
      "src/short.ts": "export const y = 2;",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      windowsRoot: "C:\\Projects\\MyApp",
      maxPathLength: 240,
    });

    const hits = res.diagnostics.filter((d) => d.ruleId === "long-windows-path");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.severity, "warning");
    assert.ok(hits[0]!.expression?.startsWith("C:\\Projects\\MyApp\\src\\"));
  });

  it("counts surrogate pairs as 2 UTF-16 code units", async () => {
    // 10 emojis = 20 UTF-16 code units
    const emojiDir = "\u{1F680}".repeat(10);
    const vfs = new VirtualFileSystem("/proj", {
      [`${emojiDir}/a.ts`]: "export {};",
    });

    // Root "C:\\A" (4) + "\" (1) + 20 + "\" (1) + "a.ts" (4) = 30 UTF-16 code units
    const passRes = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      windowsRoot: "C:\\A",
      maxPathLength: 30,
    });
    assert.equal(passRes.diagnostics.filter((d) => d.ruleId === "long-windows-path").length, 0);

    const warnRes = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      windowsRoot: "C:\\A",
      maxPathLength: 29,
    });
    assert.equal(warnRes.diagnostics.filter((d) => d.ruleId === "long-windows-path").length, 1);
  });
});

import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("rule: reserved-windows-names", () => {
  it("flags Windows reserved device names, extensions, trailing dots/spaces, and forbidden chars", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "CON": "bad",
      "src/nul.json": "{}",
      "src/COM1.ts": "export {};",
      "src/lpt9.log": "log",
      "src/AUX/index.js": "module.exports = {};",
      "src/trailing.": "dot",
      "src/trailing ": "space",
      "src/bad:name.ts": "colon",
      "src/bad*file.ts": "asterisk",
      "src/ctrl\x07char.txt": "ctrl",
      "src/normal.ts": "ok",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
    });

    const hits = res.diagnostics.filter((d) => d.ruleId === "reserved-windows-names");
    assert.equal(hits.length, 10);
    assert.ok(hits.every((d) => d.severity === "error"));
    assert.ok(hits.every((d) => d.location === null));
    assert.ok(!hits.some((d) => d.file === "src/normal.ts"));
  });
});

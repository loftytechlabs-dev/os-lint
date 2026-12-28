import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { VirtualFileSystem } from "../helpers/vfs.js";

describe("rule: import-case-mismatch", () => {
  it("detects static, dynamic, re-export, require, extensionless, directory index, TS->JS, multiline, and CRLF mismatches", async () => {
    const appSource = [
      "// import Wrong from './components/header';",
      "/* require('./components/header') */",
      'const str = "import \'./components/header\'";',
      'import React from "react";',
      'import Header from "./components/header";',
      "import {\r\n  Button\r\n} from './components/button.js';",
      "export { Card } from './Components/Card';",
      "const mod = import('./utils/Helper');",
      "const cjs = require('./sharedutils');",
      "import missing from './does-not-exist';",
      "const dyn = import(`./utils/${name}`);",
    ].join("\r\n");

    const vfs = new VirtualFileSystem("/proj", {
      "src/App.tsx": appSource,
      "src/components/Header.tsx": "export default function Header() {}",
      "src/components/Button.tsx": "export function Button() {}",
      "src/components/Card.ts": "export const Card = 1;",
      "src/utils/helper.ts": "export const h = 1;",
      "src/SharedUtils/index.ts": "export const u = 1;",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      rules: {
        "case-collision": "off",
      },
    });

    const hits = res.diagnostics.filter((d) => d.ruleId === "import-case-mismatch");
    assert.equal(hits.length, 5);
    assert.deepEqual(
      hits.map((h) => [h.expression, h.suggestion]),
      [
        ["./components/header", "./components/Header"],
        ["./components/button.js", "./components/Button.tsx"],
        ["./Components/Card", "./components/Card"],
        ["./utils/Helper", "./utils/helper"],
        ["./sharedutils", "./SharedUtils"],
      ]
    );
    // Check CRLF line numbers: line 5 is static import `./components/header`
    assert.equal(hits[0]!.location?.line, 5);
  });

  it("does not emit misleading import suggestions when target directory has a case collision", async () => {
    const vfs = new VirtualFileSystem("/proj", {
      "src/index.ts": 'import { a } from "./foo";\n',
      "src/Foo.ts": "export const a = 1;",
      "src/foo.ts": "export const a = 2;",
    });

    const res = await scan({
      cwd: vfs.getRootPath(),
      fs: vfs,
      rules: { "case-collision": "off" },
    });
    const hits = res.diagnostics.filter((d) => d.ruleId === "import-case-mismatch");
    assert.equal(hits.length, 0);
  });
});

import * as assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { scan } from "../../src/index.js";
import { extractImports } from "../../src/parsers/imports.js";
import { parseShellScript } from "../../src/parsers/shell.js";
import { matchSegmentGlob } from "../../src/utils/glob.js";
import { createTempProject } from "../helpers/tempdir.js";

const repoRoot = resolve(process.cwd());

describe("rigorous pre-publish verification", () => {
  it("detects quoted-value inline env assignments (FOO='a b' node x) without false positives", () => {
    const parsed1 = parseShellScript('FOO="hello world" BAR=\'a b\' node app.js');
    assert.equal(parsed1.commands.length, 1);
    assert.equal(parsed1.commands[0]!.envAssignments.length, 2);
    assert.equal(parsed1.commands[0]!.commandWord?.value, "node");

    const parsed2 = parseShellScript('"FOO=bar"');
    assert.equal(parsed2.commands[0]!.envAssignments.length, 0);
    assert.equal(parsed2.commands[0]!.commandWord?.value, "FOO=bar");

    const parsed3 = parseShellScript("npm test && cross-env NODE_ENV=production vite build");
    assert.equal(parsed3.commands.length, 2);
    assert.equal(parsed3.commands[1]!.envAssignments.length, 0);
    assert.equal(parsed3.commands[1]!.commandWord?.value, "cross-env");
  });

  it("handles pathological/adversarial JS/TS syntax and shell scripts without crashing", () => {
    const adversarialSources = [
      "",
      "   \n\r\n  ",
      "/* unterminated block comment import './bad'",
      'const s = "unterminated string import \'./bad\'',
      'const r = /foo\\/"bar\'/; import ok from "./Ok";',
      'const esc = "\\\\"; import { a } from "./Next";',
      "const tpl = `hello ${require('./InsideTemplate')} world`;",
      "const dyn = `hello ${'./not-an-import'}`;",
    ];
    for (const src of adversarialSources) {
      const imps = extractImports(src);
      assert.ok(Array.isArray(imps));
    }

    const adversarialShells = [
      "",
      "   ",
      "# rm -rf /",
      'echo "unterminated',
      "echo 'unterminated",
      "echo $(echo $(pwd))",
      "echo \\$HOME",
      "FOO=bar",
    ];
    for (const sh of adversarialShells) {
      const parsed = parseShellScript(sh);
      assert.ok(Array.isArray(parsed.commands));
    }
  });

  it("prevents catastrophic backtracking (ReDoS) in glob matching", () => {
    const evilPattern = "a*a*a*a*a*a*a*a*a*a*b";
    const evilInput = "a".repeat(80) + "c";
    const t0 = performance.now();
    const matched = matchSegmentGlob(evilPattern, evilInput);
    const elapsed = performance.now() - t0;
    assert.equal(matched, false);
    assert.ok(elapsed < 50, `Glob match took too long: ${elapsed}ms`);
  });

  it("avoids infinite loops on real circular symlinks and handles parent (../) import case mismatches", async () => {
    const tmp = createTempProject({
      "package.json": JSON.stringify({
        name: "monorepo-root",
        workspaces: ["apps/*", "packages/*"],
      }),
      "apps/web/package.json": JSON.stringify({
        name: "@repo/web",
        scripts: {
          build: 'FOO="a b" vite build',
        },
      }),
      "apps/web/src/index.ts": [
        'import { Btn } from "../../../packages/ui/src/button";',
        'import "../../../packages/ui/src/styles.css";',
      ].join("\n"),
      "packages/ui/src/Button.tsx": "export const Btn = () => null;",
      "packages/ui/src/Styles.css": "body {}",
    });

    try {
      // Create a circular directory symlink/junction `apps/web/loop -> repoRoot`
      // ("junction" works on Windows without Administrator privileges or Developer Mode)
      symlinkSync(
        tmp.dir,
        join(tmp.dir, "apps", "web", "loop"),
        process.platform === "win32" ? "junction" : "dir"
      );

      const res = await scan({ cwd: tmp.dir });
      assert.equal(res.status, "failed");
      assert.ok(res.diagnostics.some((d) => d.ruleId === "no-inline-env" && d.file === "apps/web/package.json"));
      const importHits = res.diagnostics.filter((d) => d.ruleId === "import-case-mismatch");
      assert.equal(importHits.length, 2);
      assert.ok(importHits.some((h) => h.suggestion === "../../../packages/ui/src/Button"));
      assert.ok(importHits.some((h) => h.suggestion === "../../../packages/ui/src/Styles.css"));
      assert.ok(res.diagnostics.some((d) => d.ruleId === "symlink-portability" && d.file === "apps/web/loop"));

      // Deterministic ordering across repeated runs
      const res2 = await scan({ cwd: tmp.dir });
      assert.deepEqual(res.diagnostics, res2.diagnostics);
      assert.deepEqual(res.issues, res2.issues);
    } finally {
      tmp.cleanup();
    }
  });

  it("produces a clean npm tarball with zero leaked dev files and works in downstream ESM + TypeScript consumers", async () => {
    const packDir = mkdtempSync(join(tmpdir(), "os-lint-pub-pack-"));
    const consumerDir = mkdtempSync(join(tmpdir(), "os-lint-pub-consumer-"));
    const tscJs = join(repoRoot, "node_modules", "typescript", "bin", "tsc");
    const quoteWin = (arg: string): string =>
      arg === "" ? '""' : /[ \t"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
    const runNpm = (args: string[], cwd: string, stdio: "pipe" | "inherit" = "pipe"): string => {
      if (process.platform === "win32") {
        const cmdLine = ["npm.cmd", ...args].map(quoteWin).join(" ");
        const res = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${cmdLine}"`], {
          cwd,
          encoding: "utf8",
          stdio,
          windowsVerbatimArguments: true,
        });
        if (res.status !== 0) {
          throw new Error(`npm failed (${res.status}): ${res.stderr}`);
        }
        return res.stdout ?? "";
      }
      return execFileSync("npm", args, { cwd, encoding: "utf8", stdio });
    };

    try {
      // Ensure package.json has zero runtime dependencies
      const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
      assert.equal(pkg.dependencies, undefined);

      const packOut = runNpm(["pack", "--json", "--pack-destination", packDir], repoRoot);
      const packMeta = JSON.parse(packOut)[0];
      assert.ok(packMeta, "Expected npm pack --json metadata");
      const packedFiles = packMeta.files.map((f: { path: string }) => f.path);

      // Verify no dev/test/benchmark/config files leaked into tarball
      for (const path of packedFiles) {
        assert.ok(!path.startsWith("src/"), `Leaked src file: ${path}`);
        assert.ok(!path.startsWith("tests/"), `Leaked tests file: ${path}`);
        assert.ok(!path.startsWith("benchmarks/"), `Leaked benchmarks file: ${path}`);
        assert.ok(!path.startsWith("build-test/"), `Leaked build-test file: ${path}`);
        assert.ok(!path.startsWith(".github/"), `Leaked .github file: ${path}`);
        assert.ok(path !== ".oslintignore" && path !== ".gitignore", `Leaked ignore file: ${path}`);
      }
      assert.ok(packedFiles.includes("dist/cli.js"));
      assert.ok(packedFiles.includes("dist/index.js"));
      assert.ok(packedFiles.includes("dist/index.d.ts"));
      assert.ok(packedFiles.includes("README.md"));
      assert.ok(packedFiles.includes("LICENSE"));

      const tgzPath = join(packDir, packMeta.filename);
      mkdirSync(join(consumerDir, "src"), { recursive: true });
      writeFileSync(
        join(consumerDir, "package.json"),
        JSON.stringify({ name: "downstream-consumer", type: "module", private: true }, null, 2)
      );
      writeFileSync(
        join(consumerDir, "tsconfig.json"),
        JSON.stringify(
          {
            compilerOptions: {
              target: "ES2022",
              module: "NodeNext",
              moduleResolution: "NodeNext",
              strict: true,
              noEmit: true,
              skipLibCheck: true,
            },
            include: ["src/**/*.ts"],
          },
          null,
          2
        )
      );
      writeFileSync(
        join(consumerDir, "src", "check.ts"),
        [
          'import { scan, createRuleRegistry, ConfigValidationError, type ScanResult } from "cross-plat-lint";',
          "export async function runCheck(dir: string): Promise<ScanResult> {",
          "  const reg = createRuleRegistry();",
          "  if (reg.rules.length < 22) throw new Error('Expected all built-in rules');",
          "  return scan({ cwd: dir, platforms: ['windows', 'linux', 'macos'] });",
          "}",
          "export { ConfigValidationError };",
        ].join("\n")
      );
      writeFileSync(
        join(consumerDir, "verify.mjs"),
        [
          'import assert from "node:assert/strict";',
          'import { scan } from "cross-plat-lint";',
          "const res = await scan({ cwd: process.cwd() });",
          'assert.equal(res.status, "passed");',
          'assert.equal(res.summary.rulesEnabled, 22);',
        ].join("\n")
      );

      runNpm(["install", "--no-save", tgzPath], consumerDir);

      // Verify downstream TypeScript consumer compiles against shipped .d.ts types
      if (existsSync(tscJs)) {
        execFileSync(process.execPath, [tscJs, "-p", join(consumerDir, "tsconfig.json")], {
          cwd: consumerDir,
          stdio: "pipe",
        });
      }

      // Verify downstream ESM JavaScript consumer runs cleanly
      execFileSync(process.execPath, [join(consumerDir, "verify.mjs")], {
        cwd: consumerDir,
        stdio: "pipe",
      });
    } finally {
      rmSync(packDir, { recursive: true, force: true });
      rmSync(consumerDir, { recursive: true, force: true });
    }
  });
});

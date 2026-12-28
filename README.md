<p align="center">
  <img src="https://raw.githubusercontent.com/loftytechlabs-dev/os-lint/main/docs/images/hero-banner.jpg" alt="os-lint — Write anywhere. Run everywhere. Developed by Lofty Tech Labs" width="100%" />
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/loftytechlabs-dev/os-lint/main/docs/images/logo.jpg" alt="os-lint logo" width="88" />
</p>

<h1 align="center">os-lint</h1>

<p align="center">
  <strong>Write anywhere. Run everywhere.</strong><br/>
  Catch Windows, macOS, Linux, and CI/CD compatibility bugs statically — before they fail on someone else's machine.
</p>

<p align="center">
  <strong>Zero runtime dependencies</strong> &middot;
  <strong>Node.js 18+ Native ESM</strong> &middot;
  <strong>TypeScript Strict</strong> &middot;
  <strong>22 Compatibility Rules</strong> &middot;
  <strong>MIT License</strong>
</p>

---

## Why `os-lint` Exists

Most modern JavaScript and TypeScript teams build on macOS or Linux. Everything passes locally—and then breaks immediately when a Windows contributor clones the repo or a Linux CI container runs the build:

| What works on your laptop | What breaks somewhere else | How `os-lint` catches it |
| :--- | :--- | :--- |
| `"build": "NODE_ENV=production vite build"` | Crashes on Windows `cmd.exe`: `'NODE_ENV' is not recognized as an internal or external command` | **`no-inline-env`** flags it at the exact `line:col` in `package.json` |
| `"clean": "rm -rf dist && mkdir -p out"` | Fails on Windows `cmd.exe` (`-p` creates a literal `-p` folder) | **`no-unix-commands`** catches Unix executables in command position |
| `import Header from "./components/header"` | Passes on macOS/Windows, crashes with `MODULE_NOT_FOUND` on Linux CI | **`import-case-mismatch`** walks real directory entries, never trusting host FS case insensitivity |
| `Header.tsx` and `header.tsx` in the same folder | Git checkout overwrites files or aborts on Windows and macOS | **`case-collision`** detects sibling case & Unicode NFC/NFD collisions |
| `src/.../deeply-nested/.../file.ts` or `nul.json` | Fails git checkout / Win32 tools near `260` chars or on reserved DOS device names | **`long-windows-path`** & **`reserved-windows-names`** catch them before commit |

You do **not** need a Windows PC, a virtual machine, or Docker to catch Windows bugs anymore. Run one command on macOS or Linux and know before you push.

<p align="center">
  <img src="https://raw.githubusercontent.com/loftytechlabs-dev/os-lint/main/docs/images/terminal-preview.jpg" alt="os-lint terminal scan preview" width="92%" />
</p>

---

## 30-Second Quick Start

Run directly without installation:

```bash
npx cross-plat-lint
```

Or install as a devDependency (exposes both `os-lint` and `cross-plat-lint` CLI binaries):

```bash
npm install --save-dev cross-plat-lint
```

### Everyday Recipes

```bash
# Scan a specific folder
npx os-lint ./my-project

# Fail CI on warnings too (exit code 1)
npx os-lint --strict

# Target only Windows (or Linux, or macOS)
npx os-lint --platform windows
npx os-lint --platform linux --platform macos

# Preview suggested fixes safely without modifying any files
npx os-lint --fix-preview

# Output machine-readable JSON for CI tools
npx os-lint --json

# Ignore extra paths (repeatable)
npx os-lint --ignore "coverage/**" --ignore "generated/**"

# Learn why any rule matters and how to fix it
npx os-lint --list-rules
npx os-lint --explain no-inline-env
```

---

## How It Works Under the Hood

<p align="center">
  <img src="https://raw.githubusercontent.com/loftytechlabs-dev/os-lint/main/docs/images/architecture-pipeline.jpg" alt="os-lint 4-stage static analysis architecture pipeline" width="96%" />
</p>

1. **Project Input**: Discovers root and nested workspace `package.json` files, source modules, `.gitignore`, `.oslintignore`, and optional `oslint.config.json`.
2. **Single-Pass Bounded Scanner**: Traverses the directory tree once with bounded concurrency (`24` directory workers), skips binaries and generated directories (`node_modules`, `.git`, `dist`, etc.), never follows uncontrolled symlinks, and indexes exact casing from directory listings.
3. **22 Compatibility Rules**: Evaluates script, filesystem, import, JS/TS, and repository rules in a single per-file pass (`16` file workers, `64`-entry LRU cache) so large repositories don't sit in memory or get read multiple times.
4. **Actionable Output**: Reports deterministic diagnostics with exact `line:column` locations, safe vs. review-required fix previews, terminal colors (respecting `NO_COLOR` and non-TTY pipes), stable JSON (`schemaVersion: 1`), and predictable exit codes.

---

## CLI Reference

| Flag | Description | Default |
| :--- | :--- | :--- |
| `[path]` | Project directory to scan | `.` |
| `--cwd <dir>` | Explicit working directory to scan | `process.cwd()` |
| `--platform <os>` | Target OS (`windows`, `linux`, `macos`); repeatable or comma-separated | All 3 OSes |
| `--ignore <glob>` | Additional ignore pattern (repeatable) | — |
| `--strict` | Treat warnings as errors (exit code `1`) | `false` |
| `--json` | Emit stable machine-readable JSON to `stdout` | `false` |
| `--max-path <n>` | Windows path length warning threshold (UTF-16 code units) | `240` |
| `--windows-root <path>` | Estimated Windows checkout root for path length calculation | `C:\Projects\App` |
| `--rule <id=level>` | Override rule level (`error`, `warning`, `off`); repeatable | Rule defaults |
| `--fix-preview` | Show suggested fixes (`[safe fix preview]` vs `[review required]`) without editing files | `false` |
| `--list-rules` | Print all 22 built-in rules | — |
| `--explain <rule-id>` | Print detailed rationale and remediation for a rule | — |
| `--verbose` | Show target platforms, full guidance, scan notices, and per-rule timings | `false` |
| `--quiet` | Suppress header and clean summaries | `false` |
| `-v, --version` | Print version | — |
| `-h, --help` | Print CLI help | — |

### Exit Codes

| Code | Meaning |
| :---: | :--- |
| **`0`** | Clean pass (no errors; warnings allowed unless `--strict` is set) |
| **`1`** | Compatibility errors found (or warnings found when `--strict` is enabled) |
| **`2`** | Invalid CLI arguments, invalid `oslint.config.json`, or incomplete/failed scan (permission error, unreadable directory, malformed JSON) |

---

## Complete Rule Guide (22 Rules)

### Core Rules (7 Mandatory)

#### 1. `no-inline-env` (`error` &middot; Windows)
Catches POSIX `KEY=VALUE` assignments at the start of commands or after `&&` / `;` / `||` in npm scripts—while **ignoring** `cross-env`, quoted strings, and CLI flags like `--config=production`.

```diff
- "build": "NODE_ENV=production vite build"
+ "build": "cross-env NODE_ENV=production vite build"
```

#### 2. `no-unix-commands` (`error` &middot; Windows)
Catches Unix-only executables (`rm`, `cp`, `mv`, `mkdir -p`, `touch`, `export`, `cat`, `chmod`, `chown`, `ln`, `sed`, `awk`, `grep`, `which`, `xargs`, `head`, `tail`, `uname`, `pwd`, `env`, `source`) in executable command positions—never flagging filenames (`scripts/rm-dist.js`), arguments, or comments.

```diff
- "clean": "rm -rf dist && mkdir -p dist"
+ "clean": "node -e \"const fs=require('fs');fs.rmSync('dist',{recursive:true,force:true});fs.mkdirSync('dist',{recursive:true})\""
```

#### 3. `no-posix-subshell` (`warning` &middot; Windows)
Catches `$(cmd)`, `` `cmd` ``, `${VAR}`, `$HOME`, `$PWD`, `$((...))`, `~/`, subshell groupings `(...)`, and POSIX redirections (`&>`, `<<<`). Does **not** blindly flag portable `&&`, `||`, `|`, `2>&1`, or single-quoted strings, and adapts guidance when `config.script-shell` is set.

#### 4. `reserved-windows-names` (`error` &middot; Windows)
Recursively checks every file and folder segment (case-insensitively) for Windows DOS device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, with or without extensions like `nul.json`), trailing dots (`file.`), trailing spaces (`file `), forbidden characters (`< > : " / \ | ? *`), and ASCII control characters.

#### 5. `case-collision` (`error` &middot; Windows, macOS)
Finds sibling files or folders inside the **same** parent directory whose names differ only by case or Unicode NFC/NFD normalization (e.g. `Header.tsx` and `header.tsx` in `src/components/`). Does not flag identical names in different folders.

#### 6. `import-case-mismatch` (`warning` &middot; Linux)
Parses static ES imports, multiline imports, dynamic `import("...")`, re-exports (`export ... from`), and CommonJS `require("...")` across `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts`, `.cts` (plus `.json`/`.css` assets and TS `.js` -> `.ts`/`.tsx` mapping). Walks **real directory entries** to catch wrong casing, ignores comments/strings/missing modules/ambiguous collisions, and suggests exact replacements.

```diff
- import Header from "./components/header";
+ import Header from "./components/Header";
```

#### 7. `long-windows-path` (`warning` &middot; Windows)
Estimates the Windows checkout path (`windowsRoot + relativePath`) in **UTF-16 code units** rather than measuring your local macOS/Linux path. Defaults to `240` under `C:\Projects\App` (configurable via `--max-path` and `--windows-root`).

---

### Advanced Rules (15 Optional / Configurable)

<details>
<summary><strong>Shell &amp; npm Scripts (5 rules)</strong></summary>

| Rule ID | Severity | Targets | What It Detects |
| :--- | :--- | :--- | :--- |
| `no-windows-only-commands` | `error` | Linux, macOS | `del`, `erase`, `xcopy`, `robocopy`, `cmd`, `powershell`, `setx`, `cls`, `rmdir /s`, `copy` |
| `no-shell-specific-expansion` | `warning` | Windows, Linux, macOS | `%VAR%`, `$env:VAR`, `${VAR:-default}`, bash brace expansion `{a,b}` |
| `no-unportable-script-paths` | `warning` | Windows, Linux, macOS | Drive/UNC paths (`C:\...`, `\\srv\share`), Unix system paths (`/usr/bin/...`), backslash relative paths (`scripts\build.js`) |
| `no-unportable-shell-globs` | `warning` | Windows | Unquoted shell globs (`src/**/*.ts`) and bash extended globs |
| `no-unportable-null-device` | `error` | Windows, Linux, macOS | `/dev/null` (fails on Windows) and `> NUL` (creates a literal `NUL` file on Unix) |

</details>

<details>
<summary><strong>JavaScript &amp; TypeScript Source (6 rules)</strong></summary>

> Uses lightweight comment-aware lexical scanning and skips code guarded by `process.platform` / `os.platform()` checks or fallback patterns (`process.env.HOME || process.env.USERPROFILE`).

| Rule ID | Severity | Targets | What It Detects |
| :--- | :--- | :--- | :--- |
| `no-hardcoded-absolute-paths` | `warning` | Windows, Linux, macOS | Hardcoded `/Users/...`, `/home/...`, `C:\Users\...`, or drive paths in string literals |
| `no-manual-path-separators` | `warning` | Windows, Linux, macOS | `__dirname + "/..."`, `` `${process.cwd()}/...` ``, or `filePath.split("/")` |
| `no-hardcoded-temp-directory` | `warning` | Windows, Linux, macOS | `/tmp`, `/var/tmp`, or `C:\Windows\Temp` instead of `os.tmpdir()` |
| `no-hardcoded-home-directory` | `warning` | Windows, Linux, macOS | Unguarded `process.env.HOME` / `USERPROFILE` and `~/` passed directly to `fs` functions |
| `no-platform-specific-executable` | `warning` | Windows, Linux, macOS | Unguarded `child_process` calls spawning `.exe`, `.bat`, `cmd.exe`, `/bin/sh`, `rm`, `chmod`, etc. |
| `no-unportable-child-process` | `warning` | Windows, Linux, macOS | `exec` with POSIX env/subshells, and `spawn("npm" \| "npx" \| "yarn" \| "pnpm")` missing `.cmd` or `shell: true` handling |

</details>

<details>
<summary><strong>Repository &amp; Configuration (4 rules)</strong></summary>

| Rule ID | Severity | Targets | What It Detects |
| :--- | :--- | :--- | :--- |
| `shebang-crlf` | `error` | Linux, macOS | `#!` shebang lines ending in `\r\n` (causes `/usr/bin/env: 'node\r': No such file`) |
| `missing-executable-bit` | `warning` | Linux, macOS | Shebang scripts and `package.json` `bin` files missing `+x` (`0o111`) on POSIX hosts |
| `symlink-portability` | `warning` | Windows | Repository symlinks that require Windows Developer Mode or `core.symlinks=true` |
| `platform-specific-dependency` | `warning` | Windows, Linux, macOS | `fsevents`, `winreg`, `inotify`, etc. placed in `dependencies`/`devDependencies` instead of `optionalDependencies`, or restrictive `package.json` `os` fields |

</details>

---

## Configuration

`os-lint` requires **zero configuration** to start. To customize rules or ignore patterns for your team, add an optional `oslint.config.json`:

```json
{
  "platforms": ["windows", "linux", "macos"],
  "strict": false,
  "maxPathLength": 240,
  "windowsRoot": "C:\\Projects\\MyApp",
  "ignore": [
    "coverage/**",
    "generated/**"
  ],
  "rules": {
    "no-inline-env": "error",
    "no-unix-commands": "error",
    "case-collision": "error",
    "import-case-mismatch": "warning",
    "long-windows-path": "warning",
    "no-hardcoded-absolute-paths": "off"
  }
}
```

**Precedence:** `CLI Flags` &rarr; `oslint.config.json` &rarr; `Built-in Defaults`

**Ignore Rules (`.gitignore` & `.oslintignore`)**:
`os-lint` automatically skips `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`, `.nuxt`, `.cache`, and `.turbo`, and reads `.gitignore` and `.oslintignore` (including nested directories). Supported `.gitignore` subset: `#` comments, escaped `\#`/`\!`/`\ `, `*`, `?`, `[abc]`/`[!abc]`, `**`, leading `/`, trailing `/` (directory-only), and `!` negation.

---

## Programmatic API

Use `os-lint` directly inside build tools, pre-commit scripts, or custom linters with full TypeScript types:

```typescript
import { scan, type Rule, type ScanResult } from "cross-plat-lint";

const customRule: Rule = {
  meta: {
    id: "no-bat-files",
    title: "Warn on legacy .bat scripts",
    category: "repository",
    defaultSeverity: "warning",
    platforms: ["linux", "macos"],
    description: "Flags Windows batch files.",
    rationale: ".bat files do not execute on Unix.",
    remediation: "Replace with a Node.js script.",
    fixSafety: "review-required",
    mandatory: false,
  },
  run(context) {
    for (const file of context.index.files) {
      if (file.extension === ".bat") {
        context.report({
          platforms: ["linux", "macos"],
          file: file.relativePath,
          location: null,
          message: "Batch file will not run on Linux or macOS.",
          remediation: "Use a cross-platform Node.js script.",
        });
      }
    }
  },
};

const result: ScanResult = await scan({
  cwd: process.cwd(),
  platforms: ["windows", "linux"],
  strict: true,
  customRules: [customRule],
});

console.log(result.status, result.summary);
```

---

## GitHub Actions Integration

Add a single step to catch cross-platform issues on every pull request:

```yaml
name: Cross-Platform Compatibility
on: [push, pull_request]

jobs:
  os-lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npx cross-plat-lint --strict
```

---

## Performance & Benchmarks

`os-lint` uses bounded async directory traversal (`24` workers), a single-pass per-file rule runner (`16` workers), a `64`-entry LRU text cache, and linear-time glob matching with zero regex backtracking.

Run the reproducible benchmark generator yourself:

```bash
npm run benchmark
```

**Measured results** on **macOS (`darwin x64`)**, **Node.js `v25.9.0`**, **12 CPUs** (synthetic TypeScript repositories with relative imports and `package.json`):

| Repository Size | Total Duration | Traversal | Rule Execution | Throughput | RSS After |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 files | 26.0 ms | 8 ms | 15 ms | 3,842 files/s | 48.9 MB |
| 1,000 files | 93.7 ms | 33 ms | 61 ms | 10,678 files/s | 56.8 MB |
| 10,000 files | 719.7 ms | 224 ms | 495 ms | 13,894 files/s | 85.3 MB |
| 50,000 files | 3,443.5 ms | 1,063 ms | 2,380 ms | 14,520 files/s | 191.5 MB |

---

## Security & Trust Model

`os-lint` treats every scanned codebase as **untrusted input**:

- **Zero runtime dependencies** — minimal supply-chain footprint (`60.0 kB` packed).
- **Never executes project code** — does not run `npm` scripts, `import()` scanned files, `eval()`, or load JS config files (`oslint.config.js` is intentionally unsupported).
- **No network requests or telemetry** — works completely offline.
- **Controlled symlinks & resource limits** — does not traverse directory symlinks, skips binaries and files above `maxFileSizeBytes` (`2 MiB` default), and strips ANSI/control characters from terminal output to prevent escape-sequence injection.

---

## Supported Platforms, Verification & Known Limitations

- **Node.js compatibility**: `>= 18.0.0` (matrix targets Node `18`, `20`, and `22`).
- **Local verification**: All `47` unit/integration tests (`94.10%` line coverage), tarball smoke tests, downstream TypeScript/ESM consumer checks, and benchmarks were executed locally on **macOS (`darwin x64`)**. Windows-reserved filenames, case-colliding files, permission errors, and broken symlinks are tested via virtual filesystem fixtures ([vfs.ts](./tests/helpers/vfs.ts)).
- **CI matrix**: [.github/workflows/ci.yml](./.github/workflows/ci.yml) configures `ubuntu-latest`, `macos-latest`, and `windows-latest` (`cmd` and `pwsh` shells) across Node `18`, `20`, and `22`. Live Windows and Linux CI runs are pending repository push to GitHub Actions.
- **Known limitations**:
  - Static analysis cannot prove complete runtime portability for dynamic/computed values or native binaries.
  - JS/TS code rules (`no-hardcoded-*`, `no-manual-path-separators`, `no-platform-specific-executable`, `no-unportable-child-process`) use comment-aware lexical scanning and local `process.platform` guard heuristics rather than a full TypeScript compiler AST.
  - `import-case-mismatch` checks relative paths (`./`, `../`) against real directory entries; custom `tsconfig.json` `paths` or bundler aliases are not resolved.
  - `missing-executable-bit` skips real Windows NTFS filesystems because Windows does not track POSIX `+x` mode bits.
  - `case-collision` normalizes names with Unicode NFC + `.toLowerCase()`, which handles common NFC/NFD differences but not locale-specific filesystem Upcase tables.

---

## Contributing & License

Contributions are welcome! Before opening a pull request, run:

```bash
npm run typecheck
npm run build
npm test
npm run test:smoke
```

MIT &copy; 2026 **Lofty Tech Labs** — see [LICENSE](./LICENSE).

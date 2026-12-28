import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";
import { basenamePosix } from "../utils/paths.js";

const WINDOWS_ONLY_COMMANDS: Readonly<Record<string, string>> = {
  del: "`del` is a Windows cmd.exe builtin and fails on Linux/macOS. Use `rimraf` or Node.js `fs.rmSync`.",
  erase: "`erase` is a Windows cmd.exe builtin and fails on Linux/macOS. Use `rimraf` or Node.js `fs.rmSync`.",
  xcopy: "`xcopy` is a Windows-only utility. Use `cpy-cli` or Node.js `fs.cpSync(..., { recursive: true })`.",
  robocopy: "`robocopy` is a Windows-only utility. Use `cpy-cli` or Node.js `fs.cpSync(..., { recursive: true })`.",
  setx: "`setx` is a Windows-only utility. Use `cross-env` or `.env` configuration.",
  cls: "`cls` is a Windows cmd.exe builtin and fails on Linux/macOS.",
  "cmd.exe": "`cmd.exe` is Windows-only and fails on Linux/macOS.",
  cmd: "`cmd` is Windows-only and fails on Linux/macOS.",
  "powershell.exe": "`powershell.exe` is Windows-only. Use a Node.js script.",
  powershell: "`powershell` is not installed by default on Linux/macOS. Use a Node.js script.",
  rd: "`rd` is a Windows cmd.exe builtin. Use `rimraf` or `fs.rmSync`.",
};

export const noWindowsOnlyCommandsRule: Rule = {
  meta: {
    id: "no-windows-only-commands",
    title: "Disallow Windows-only commands in npm scripts",
    category: "scripts",
    defaultSeverity: "error",
    platforms: ["linux", "macos"],
    description:
      "Detects Windows-specific shell commands (such as del, xcopy, robocopy, cmd, powershell, setx) in package.json scripts.",
    rationale:
      "Windows cmd.exe builtins and Windows executables are missing on Linux and macOS, breaking cross-platform builds and CI pipelines.",
    remediation: "Replace Windows-only commands with Node.js APIs or cross-platform npm CLIs.",
    fixSafety: "review-required",
    mandatory: false,
  },
  run(context) {
    for (const pkg of context.index.packageJsons) {
      if (!pkg.parsed) continue;
      const details = parsePackageJsonDetails(pkg);
      for (const script of details.scripts) {
        const parsed = parseShellScript(script.value);
        for (const cmd of parsed.commands) {
          if (!cmd.commandWord) continue;
          const base = basenamePosix(cmd.commandWord.value.replace(/\\/g, "/")).toLowerCase();
          let message = WINDOWS_ONLY_COMMANDS[base];

          // Conditional Windows-specific flags for commands that also exist on Unix
          if (!message && base === "rmdir") {
            const hasWinFlag = cmd.args.some((a) => /^\/[sq]/i.test(a.value));
            if (hasWinFlag) {
              message =
                "`rmdir /s /q` uses Windows cmd.exe flags and fails on Linux/macOS. Use `rimraf` or Node.js `fs.rmSync`.";
            }
          } else if (!message && base === "copy") {
            const hasWinFlagOrSlash = cmd.args.some((a) => /^\/[vy]/i.test(a.value) || a.value.includes("\\"));
            if (hasWinFlagOrSlash || cmd.args.length >= 2) {
              message =
                "`copy` is a Windows cmd.exe builtin and is unavailable on Linux/macOS. Use `cpy-cli` or Node.js `fs.cpSync`.";
            }
          }

          if (!message) continue;

          const loc = script.locationAt(cmd.commandWord.offset);
          context.report({
            platforms: ["linux", "macos"],
            file: pkg.relativePath,
            location: loc,
            expression: cmd.commandWord.raw,
            message,
            remediation: "Use a cross-platform Node.js script or npm CLI package.",
            suggestion: "Replace with Node.js `fs` APIs or a cross-platform package.",
            fix: {
              description: `Replace Windows-only command \`${base}\` in script "${script.name}".`,
              safety: "review-required",
              location: loc,
            },
          });
        }
      }
    }
  },
};

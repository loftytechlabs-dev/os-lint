import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";

const CMD_PERCENT_VAR_RE = /%[A-Za-z_][A-Za-z0-9_]*%/;
const POWERSHELL_ENV_RE = /\$env:[A-Za-z_][A-Za-z0-9_]*/i;
const POSIX_PARAM_MOD_RE = /\$\{[A-Za-z_][A-Za-z0-9_]*[:#%/?+\-][^}]+\}/;
const BASH_BRACE_EXPANSION_RE = /\{(?:[^{}\s]+,[^{}\s]+|\d+\.\.\d+)\}/;

export const noShellSpecificExpansionRule: Rule = {
  meta: {
    id: "no-shell-specific-expansion",
    title: "Warn on shell-specific variable and brace expansions",
    category: "scripts",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects cmd.exe %VAR% syntax, PowerShell $env:VAR syntax, bash parameter modifiers (${VAR:-default}), and brace expansions ({a,b}).",
    rationale:
      "These expansion forms are tied to a single shell family (cmd.exe, PowerShell, or Bash) and silently pass literal text or fail in other shells.",
    remediation: "Perform variable defaults and string expansion in a Node.js script.",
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
          const words = cmd.commandWord ? [cmd.commandWord, ...cmd.args] : [...cmd.args];
          for (const word of words) {
            if (word.quoted === "single") continue;

            if (CMD_PERCENT_VAR_RE.test(word.raw)) {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["linux", "macos"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: "Windows cmd.exe `%VAR%` expansion is not expanded on Linux or macOS shells.",
                remediation: "Read environment variables inside a Node.js script (`process.env`).",
                suggestion: "Use a Node.js script with `process.env`.",
                fix: { description: "Replace `%VAR%` with Node.js `process.env`.", safety: "review-required", location: loc },
              });
              continue;
            }

            if (POWERSHELL_ENV_RE.test(word.raw)) {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["windows", "linux", "macos"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: "PowerShell `$env:VAR` syntax fails in cmd.exe, sh, and bash.",
                remediation: "Read environment variables inside a Node.js script (`process.env`).",
                suggestion: "Use a Node.js script with `process.env`.",
                fix: { description: "Replace `$env:VAR` with Node.js `process.env`.", safety: "review-required", location: loc },
              });
              continue;
            }

            if (POSIX_PARAM_MOD_RE.test(word.raw)) {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["windows", "linux", "macos"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: "POSIX/Bash parameter expansion modifier fails on Windows cmd.exe and may differ across POSIX sh implementations.",
                remediation: "Compute default or modified values in Node.js.",
                suggestion: "Move conditional parameter logic into a Node.js script.",
                fix: { description: "Replace parameter expansion modifier with Node.js code.", safety: "review-required", location: loc },
              });
              continue;
            }

            if (word.quoted === "none" && BASH_BRACE_EXPANSION_RE.test(word.raw)) {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["windows", "linux"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: "Bash brace expansion `{a,b}` is not supported in Windows cmd.exe or Debian/Ubuntu `/bin/sh` (dash).",
                remediation: "List arguments explicitly or expand paths in a Node.js script.",
                suggestion: "Expand the list explicitly or use Node.js.",
                fix: { description: "Avoid bash brace expansion in npm scripts.", safety: "review-required", location: loc },
              });
            }
          }
        }
      }
    }
  },
};

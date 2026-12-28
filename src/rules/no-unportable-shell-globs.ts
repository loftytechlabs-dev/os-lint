import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";

const GLOB_CHARS_RE = /[*?]|\[[^\]]+\]/;
const EXTGOB_RE = /[@?!+*]\([^)]+\)/;

export const noUnportableShellGlobsRule: Rule = {
  meta: {
    id: "no-unportable-shell-globs",
    title: "Warn on unquoted shell globs in npm scripts",
    category: "scripts",
    defaultSeverity: "warning",
    platforms: ["windows"],
    description:
      "Detects unquoted glob patterns in npm scripts whose expansion depends on shell behavior (POSIX shells expand globs; Windows cmd.exe passes them literally).",
    rationale:
      "POSIX shells expand unquoted globs before invoking the target binary, whereas Windows cmd.exe passes literal glob strings; quoting globs ensures tools that support globs behave identically across OSes.",
    remediation:
      "Quote glob arguments (`\"src/**/*.ts\"`) when the CLI supports globbing, or perform file discovery in a Node.js script.",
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
          const cmdName = cmd.commandWord.value;
          // Skip node -e / cross-env / echo
          if (cmdName === "node" || cmdName === "echo") continue;

          for (const arg of cmd.args) {
            if (arg.quoted !== "none") continue;
            if (arg.value.startsWith("-")) continue;
            if (/^https?:\/\//i.test(arg.value)) continue;

            if (EXTGOB_RE.test(arg.value)) {
              const loc = script.locationAt(arg.offset);
              context.report({
                platforms: ["windows", "linux"],
                file: pkg.relativePath,
                location: loc,
                expression: arg.raw,
                message: "Bash extended glob syntax is unsupported in Windows cmd.exe and POSIX `/bin/sh`.",
                remediation: "Perform file matching inside a Node.js script.",
                suggestion: "Use a Node.js script for file matching.",
                fix: { description: "Replace extended glob with Node.js file matching.", safety: "review-required", location: loc },
              });
              continue;
            }

            if (GLOB_CHARS_RE.test(arg.value)) {
              const loc = script.locationAt(arg.offset);
              context.report({
                platforms: ["windows"],
                file: pkg.relativePath,
                location: loc,
                expression: arg.raw,
                message: `Unquoted glob \`${arg.raw}\` is expanded by POSIX shells on Linux/macOS but passed literally by Windows cmd.exe.`,
                remediation: `Quote the glob (\`"${arg.value}"\`) if \`${cmdName}\` expands globs internally, or enumerate files in Node.js.`,
                suggestion: `"${arg.value}"`,
                fix: {
                  description: `Quote glob argument \`${arg.raw}\` for consistent CLI globbing.`,
                  replacement: `"${arg.value}"`,
                  safety: "review-required",
                  location: loc,
                },
              });
            }
          }
        }
      }
    }
  },
};

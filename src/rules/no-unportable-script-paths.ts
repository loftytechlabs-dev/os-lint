import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";

const WIN_DRIVE_OR_UNC_RE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/;
const UNIX_SYS_ABS_RE = /^\/(?:usr|bin|sbin|etc|var|tmp|opt|home|Users|root|dev|proc|sys)(?:\/|$)/;

export const noUnportableScriptPathsRule: Rule = {
  meta: {
    id: "no-unportable-script-paths",
    title: "Warn on OS-specific paths and backslash path literals in npm scripts",
    category: "scripts",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects Windows drive/UNC paths, Unix system absolute paths (/usr/bin, /tmp), and backslash-separated relative paths in npm scripts.",
    rationale:
      "Backslash paths are treated as escape sequences by POSIX sh/bash, while drive letters and /usr/bin paths only exist on a single OS family.",
    remediation: "Use relative forward-slash paths for Node tools or resolve paths dynamically via Node.js `path`.",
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
            const val = word.value;
            if (/^https?:\/\//i.test(val)) continue;

            if (WIN_DRIVE_OR_UNC_RE.test(val)) {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["linux", "macos"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: "Windows drive or UNC path in npm script is invalid on Linux and macOS.",
                remediation: "Use project-relative paths or resolve paths dynamically in Node.js.",
                suggestion: "Replace with a project-relative path.",
                fix: { description: "Replace Windows absolute path with a relative path.", safety: "review-required", location: loc },
              });
              continue;
            }

            if (UNIX_SYS_ABS_RE.test(val) && val !== "/dev/null") {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["windows"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: `Unix absolute path "${val}" does not exist on Windows.`,
                remediation: "Use project-relative paths or Node.js APIs such as `os.tmpdir()`.",
                suggestion: "Replace with a cross-platform relative path or Node.js API.",
                fix: { description: "Replace Unix absolute path with a cross-platform alternative.", safety: "review-required", location: loc },
              });
              continue;
            }

            // Backslash path separators in script tokens (excluding regexes or escape-heavy inline node -e code)
            if (
              cmd.commandWord?.value !== "node" &&
              /(?:\.\.\\|\.\\|[A-Za-z0-9_-]+\\[A-Za-z0-9_.-]+)/.test(word.raw)
            ) {
              const loc = script.locationAt(word.offset);
              context.report({
                platforms: ["linux", "macos"],
                file: pkg.relativePath,
                location: loc,
                expression: word.raw,
                message: "Backslash path separators in npm scripts are interpreted as character escapes on POSIX shells.",
                remediation: "Use forward slashes (`/`), which Node.js and most Windows CLI tools accept.",
                suggestion: word.raw.replace(/\\/g, "/"),
                fix: {
                  description: "Replace backslash path separators with forward slashes.",
                  replacement: word.raw.replace(/\\/g, "/"),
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

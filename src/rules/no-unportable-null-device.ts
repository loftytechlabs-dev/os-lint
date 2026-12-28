import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";

export const noUnportableNullDeviceRule: Rule = {
  meta: {
    id: "no-unportable-null-device",
    title: "Disallow OS-specific null device redirections (/dev/null vs NUL)",
    category: "scripts",
    defaultSeverity: "error",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects `/dev/null` (fails on Windows cmd.exe) and `NUL` redirection targets (creates a literal file named NUL on Linux/macOS) in npm scripts.",
    rationale:
      "`/dev/null` does not exist in Windows cmd.exe, while redirecting to `NUL` on Unix creates a stray file named `NUL` in the repository.",
    remediation:
      "Suppress or redirect command output inside a Node.js script (`stdio: 'ignore'` or `fs.createWriteStream(os.devNull)`).",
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
          for (const redir of cmd.redirections) {
            const target = redir.target;
            if (target === "/dev/null") {
              const loc = script.locationAt(redir.offset);
              context.report({
                platforms: ["windows"],
                file: pkg.relativePath,
                location: loc,
                expression: `${redir.operator} ${target}`,
                message: "Redirection to `/dev/null` fails in Windows cmd.exe.",
                remediation: "Run the command via Node.js `child_process` with `stdio: 'ignore'` or `os.devNull`.",
                suggestion: "Use a Node.js wrapper with `stdio: 'ignore'` or `os.devNull`.",
                fix: { description: "Replace `/dev/null` redirection with Node.js `os.devNull`.", safety: "review-required", location: loc },
              });
            } else if (/^nul$/i.test(target)) {
              const loc = script.locationAt(redir.offset);
              context.report({
                platforms: ["linux", "macos"],
                file: pkg.relativePath,
                location: loc,
                expression: `${redir.operator} ${target}`,
                message: "Redirection to `NUL` creates a literal file named `NUL` on Linux and macOS.",
                remediation: "Run the command via Node.js `child_process` with `stdio: 'ignore'` or `os.devNull`.",
                suggestion: "Use a Node.js wrapper with `stdio: 'ignore'` or `os.devNull`.",
                fix: { description: "Replace `NUL` redirection with Node.js `os.devNull`.", safety: "review-required", location: loc },
              });
            }
          }

          for (const arg of cmd.args) {
            if (arg.value === "/dev/null") {
              const loc = script.locationAt(arg.offset);
              context.report({
                platforms: ["windows"],
                file: pkg.relativePath,
                location: loc,
                expression: arg.raw,
                message: "`/dev/null` path is unavailable on Windows.",
                remediation: "Use Node.js `os.devNull` instead of `/dev/null`.",
                suggestion: "Use `os.devNull` in Node.js.",
                fix: { description: "Replace `/dev/null` with `os.devNull`.", safety: "review-required", location: loc },
              });
            }
          }
        }
      }
    }
  },
};

import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";

const POSIX_ONLY_REDIRECTIONS = new Set(["&>", "&>>", "<<<", "2>>", "1>>"]);

export const noPosixSubshellRule: Rule = {
  meta: {
    id: "no-posix-subshell",
    title: "Warn on POSIX subshell, variable expansion, and shell syntax",
    category: "scripts",
    defaultSeverity: "warning",
    platforms: ["windows"],
    description:
      "Detects POSIX command substitutions ($(cmd), `cmd`), shell variable expansions ($VAR, ${VAR}), arithmetic expansions, tilde expansion, and shell-specific subshell groupings in npm scripts.",
    rationale:
      "Windows cmd.exe uses %VAR% instead of $VAR/${VAR} and does not support $(...) or backtick command substitution; PowerShell treats backticks as escape characters and requires $env:VAR for environment variables.",
    remediation:
      "Move dynamic command logic, variable interpolation, and path expansion into a Node.js script.",
    fixSafety: "review-required",
    mandatory: true,
  },
  run(context) {
    for (const pkg of context.index.packageJsons) {
      if (!pkg.parsed) continue;
      const details = parsePackageJsonDetails(pkg);
      const scriptShell = details.scriptShell?.toLowerCase() ?? "";
      const isPosixShellConfigured =
        scriptShell.endsWith("bash") ||
        scriptShell.endsWith("bash.exe") ||
        scriptShell.endsWith("/sh") ||
        scriptShell === "sh" ||
        scriptShell.endsWith("zsh");
      const isPowerShellConfigured =
        scriptShell.includes("powershell") || scriptShell.includes("pwsh");

      for (const script of details.scripts) {
        const parsed = parseShellScript(script.value);

        for (const exp of parsed.expansions) {
          const loc = script.locationAt(exp.offset);

          if (exp.kind === "command-sub" || exp.kind === "backtick") {
            const detail = isPosixShellConfigured
              ? `Command substitution (${exp.kind === "backtick" ? "backticks" : "$(...)"}) relies on configured POSIX shell "${details.scriptShell}", which may not exist on all Windows machines.`
              : isPowerShellConfigured && exp.kind === "backtick"
                ? "Backtick syntax is an escape character in PowerShell, not command substitution."
                : `POSIX command substitution \`${exp.raw}\` is unsupported in the default Windows npm shell (cmd.exe).`;

            context.report({
              platforms: ["windows"],
              file: pkg.relativePath,
              location: loc,
              expression: exp.raw,
              message: detail,
              remediation:
                "Compute dynamic values inside a Node.js script using `child_process` or Node APIs instead of shell command substitution.",
              suggestion: "Extract the command substitution logic into a Node.js script.",
              fix: {
                description: `Replace ${exp.raw} with a cross-platform Node.js script.`,
                safety: "review-required",
                location: loc,
              },
            });
            continue;
          }

          if (exp.kind === "braced-var" || exp.kind === "var") {
            // If PowerShell is explicitly configured, `$VAR` is not an env var unless `$env:VAR`
            const detail = isPosixShellConfigured
              ? `POSIX variable expansion \`${exp.raw}\` relies on configured shell "${details.scriptShell}" being available on Windows.`
              : isPowerShellConfigured
                ? `POSIX variable syntax \`${exp.raw}\` does not read environment variables in PowerShell (PowerShell uses \`$env:${exp.name ?? "VAR"}\`).`
                : `POSIX variable expansion \`${exp.raw}\` is not expanded by the default Windows cmd.exe shell (cmd.exe uses \`%${exp.name ?? "VAR"}%\`).`;

            context.report({
              platforms: ["windows"],
              file: pkg.relativePath,
              location: loc,
              expression: exp.raw,
              message: detail,
              remediation:
                "Read environment variables via `process.env` in a Node.js script or pass variables with `cross-env` / `cross-var`.",
              suggestion: "Use `process.env` in a Node.js script.",
              fix: {
                description: `Replace shell variable expansion \`${exp.raw}\` with Node.js \`process.env\`.`,
                safety: "review-required",
                location: loc,
              },
            });
            continue;
          }

          if (exp.kind === "arithmetic") {
            context.report({
              platforms: ["windows"],
              file: pkg.relativePath,
              location: loc,
              expression: exp.raw,
              message: `POSIX arithmetic expansion \`${exp.raw}\` is not supported in Windows cmd.exe.`,
              remediation: "Perform arithmetic calculations inside a Node.js script.",
              suggestion: "Move arithmetic evaluation into Node.js.",
              fix: {
                description: `Replace \`${exp.raw}\` with Node.js code.`,
                safety: "review-required",
                location: loc,
              },
            });
            continue;
          }

          if (exp.kind === "tilde") {
            context.report({
              platforms: ["windows"],
              file: pkg.relativePath,
              location: loc,
              expression: exp.raw,
              message: "Tilde (`~`) home directory expansion is not performed by Windows cmd.exe.",
              remediation: "Resolve the user's home directory using Node.js `os.homedir()`.",
              suggestion: "Use `os.homedir()` in a Node.js script.",
              fix: {
                description: "Replace tilde home expansion with `os.homedir()`.",
                safety: "review-required",
                location: loc,
              },
            });
          }
        }

        // Subshell grouping (...)
        for (const groupOffset of parsed.subshellGroupingOffsets) {
          const loc = script.locationAt(groupOffset);
          context.report({
            platforms: ["windows"],
            file: pkg.relativePath,
            location: loc,
            expression: "(...)",
            message: isPosixShellConfigured
              ? `Subshell grouping \`(...)\` relies on configured POSIX shell "${details.scriptShell}".`
              : "Subshell grouping `(...)` has different scoping and error-handling semantics between POSIX sh, cmd.exe, and PowerShell.",
            remediation:
              "Orchestrate multi-step commands using a Node.js script or npm script helpers like `npm-run-all2`.",
            suggestion: "Use a Node.js script for grouped subshell execution.",
            fix: {
              description: "Replace subshell grouping with a Node.js script.",
              safety: "review-required",
              location: loc,
            },
          });
        }

        // Shell-specific redirections (&>, &>>, <<<, etc.)
        for (const cmd of parsed.commands) {
          for (const redir of cmd.redirections) {
            if (POSIX_ONLY_REDIRECTIONS.has(redir.operator)) {
              const loc = script.locationAt(redir.offset);
              const expr = redir.target ? `${redir.operator} ${redir.target}` : redir.operator;
              context.report({
                platforms: ["windows"],
                file: pkg.relativePath,
                location: loc,
                expression: expr,
                message: `Shell redirection \`${redir.operator}\` is not supported by Windows cmd.exe.`,
                remediation:
                  "Use standard `> file 2>&1` (supported in both POSIX sh and cmd.exe) or handle I/O in Node.js.",
                suggestion:
                  redir.operator === "&>" ? `> ${redir.target || "output.log"} 2>&1` : "Handle redirection in Node.js.",
                fix: {
                  description: `Replace \`${redir.operator}\` redirection with portable \`> ... 2>&1\` or Node.js file I/O.`,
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

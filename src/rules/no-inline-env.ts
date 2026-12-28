import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";

export const noInlineEnvRule: Rule = {
  meta: {
    id: "no-inline-env",
    title: "Disallow POSIX inline environment assignments in npm scripts",
    category: "scripts",
    defaultSeverity: "error",
    platforms: ["windows"],
    description:
      "Detects POSIX-style inline environment variable assignments (e.g. NODE_ENV=production cmd) in package.json scripts.",
    rationale:
      "The default Windows npm script shell (cmd.exe) treats KEY=VALUE prefixes as executable names rather than environment assignments, causing 'is not recognized as an internal or external command' errors.",
    remediation:
      "Wrap the command with `cross-env` or set the environment variable inside a Node.js script.",
    fixSafety: "review-required",
    mandatory: true,
  },
  run(context) {
    for (const pkg of context.index.packageJsons) {
      if (!pkg.parsed) continue;
      const details = parsePackageJsonDetails(pkg);
      for (const script of details.scripts) {
        const parsed = parseShellScript(script.value);
        for (const cmd of parsed.commands) {
          if (cmd.envAssignments.length === 0) continue;

          const firstAssign = cmd.envAssignments[0]!;
          const assignText = cmd.envAssignments.map((a) => a.raw).join(" ");
          const restParts: string[] = [];
          if (cmd.commandWord) restParts.push(cmd.commandWord.raw);
          for (const arg of cmd.args) restParts.push(arg.raw);
          const fullSegment = restParts.length > 0 ? `${assignText} ${restParts.join(" ")}` : assignText;
          const replacement = `cross-env ${fullSegment}`;

          context.report({
            platforms: ["windows"],
            file: pkg.relativePath,
            location: script.locationAt(firstAssign.offset),
            expression: fullSegment,
            message:
              "POSIX environment assignment is incompatible with the default Windows npm shell.",
            remediation:
              "Use `cross-env` or set the variable inside a Node.js script.",
            suggestion: replacement,
            fix: {
              description: `Prefix inline environment assignment with cross-env in script "${script.name}" (requires cross-env package).`,
              replacement,
              safety: "review-required",
              location: script.locationAt(firstAssign.offset),
            },
          });
        }
      }
    }
  },
};

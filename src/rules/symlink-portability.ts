import type { Rule } from "../types.js";

export const symlinkPortabilityRule: Rule = {
  meta: {
    id: "symlink-portability",
    title: "Warn on repository symbolic links that may fail on Windows",
    category: "repository",
    defaultSeverity: "warning",
    platforms: ["windows"],
    description:
      "Detects symbolic links inside the repository that require Windows Developer Mode, elevated privileges, or `git config core.symlinks true`.",
    rationale:
      "Without elevated privileges or Developer Mode, Git on Windows checks out symbolic links as plain text files containing the link path, breaking builds and imports.",
    remediation:
      "Replace repository symlinks with build-time copies, workspace references, or document `core.symlinks=true` + Windows Developer Mode.",
    fixSafety: "review-required",
    mandatory: false,
  },
  run(context) {
    for (const link of context.index.symlinks) {
      context.report({
        platforms: ["windows"],
        file: link.relativePath,
        location: null,
        expression: link.relativePath,
        message: link.isBroken
          ? "Broken symbolic link detected; symlinks also require Windows Developer Mode or elevated privileges."
          : "Symbolic link detected; on Windows without Developer Mode or `core.symlinks=true`, Git checks out symlinks as plain text files.",
        remediation:
          "Avoid committing symlinks when targeting Windows, or document `git config core.symlinks true` and Windows Developer Mode.",
        suggestion: "Replace repository symlink with workspace resolution or a portable script.",
        fix: {
          description: `Review symlink "${link.relativePath}" for Windows checkout compatibility.`,
          safety: "review-required",
          location: null,
        },
      });
    }
  },
};

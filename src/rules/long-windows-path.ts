import type { Rule } from "../types.js";

function normalizeWindowsRoot(root: string): string {
  return root.replace(/\//g, "\\").replace(/\\+$/, "");
}

export const longWindowsPathRule: Rule = {
  meta: {
    id: "long-windows-path",
    title: "Warn on paths approaching Windows MAX_PATH limits",
    category: "filesystem",
    defaultSeverity: "warning",
    platforms: ["windows"],
    description:
      "Estimates full Windows checkout paths (configurable root + relative path) in UTF-16 code units and flags entries exceeding the threshold (default 240).",
    rationale:
      "Traditional Windows Win32 APIs and several CLI/build tools enforce a 260 UTF-16 code-unit MAX_PATH limit unless both the OS policy and every tool opt into long paths.",
    remediation:
      "Shorten deeply nested directory or file names so the estimated Windows path stays under the configured limit.",
    fixSafety: "review-required",
    mandatory: true,
  },
  run(context) {
    const root = normalizeWindowsRoot(context.config.windowsRoot);
    const maxLen = context.config.maxPathLength;

    for (const file of context.index.files) {
      const winRelative = file.relativePath.replace(/\//g, "\\");
      const estimatedPath = `${root}\\${winRelative}`;
      const utf16Len = estimatedPath.length;

      if (utf16Len > maxLen) {
        context.report({
          platforms: ["windows"],
          file: file.relativePath,
          location: null,
          expression: estimatedPath,
          message: `Estimated Windows path is ${utf16Len} UTF-16 code units (limit ${maxLen} under root "${root}"). Modern Windows supports longer paths when enabled, but many tools still fail near 260 characters.`,
          remediation: `Shorten nested directory or filenames in "${file.relativePath}" to bring the estimated Windows path under ${maxLen} UTF-16 code units.`,
          suggestion: `Shorten path "${file.relativePath}" (${utf16Len} > ${maxLen} UTF-16 code units).`,
          fix: {
            description: `Restructure or shorten "${file.relativePath}" to stay below ${maxLen} UTF-16 code units.`,
            safety: "review-required",
            location: null,
          },
        });
      }
    }
  },
};

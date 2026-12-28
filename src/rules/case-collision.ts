import type { Rule } from "../types.js";
import { joinPosix } from "../utils/paths.js";

function normalizeCaseKey(name: string): string {
  // NFC normalization reduces false negatives for visually identical accented filenames
  // created on macOS (NFD) vs Linux (NFC). Exact filesystem case folding can still
  // differ for locale-specific rules (e.g. Turkish I) or filesystem-specific Upcase tables.
  return name.normalize("NFC").toLowerCase();
}

export const caseCollisionRule: Rule = {
  meta: {
    id: "case-collision",
    title: "Disallow case-colliding filenames or directories in the same folder",
    category: "filesystem",
    defaultSeverity: "error",
    platforms: ["windows", "macos"],
    description:
      "Detects sibling files or directories within the same parent directory whose names differ only by letter case or Unicode NFC/NFD normalization.",
    rationale:
      "Case-insensitive filesystems (NTFS on Windows and default APFS/HFS+ on macOS) cannot store two entries in the same directory differing only by case, causing git checkout collisions and overwritten files.",
    remediation:
      "Rename or consolidate the conflicting entries so every name within the same directory is unique case-insensitively.",
    fixSafety: "review-required",
    mandatory: true,
  },
  run(context) {
    for (const dir of context.index.directories) {
      const groups = new Map<string, string[]>();
      for (const child of dir.children) {
        const key = normalizeCaseKey(child);
        const list = groups.get(key);
        if (list) {
          list.push(child);
        } else {
          groups.set(key, [child]);
        }
      }

      for (const entries of groups.values()) {
        if (entries.length <= 1) continue;
        const sorted = [...entries].sort();
        const dirDisplay = dir.relativePath === "" ? "." : `${dir.relativePath}/`;
        const fullPaths = sorted.map((name) => joinPosix(dir.relativePath, name));

        context.report({
          platforms: ["windows", "macos"],
          file: dirDisplay,
          location: null,
          expression: sorted.join(", "),
          message: `Entries conflict on case-insensitive filesystems: ${sorted.join(", ")}`,
          remediation: `Rename or merge conflicting entries in "${dirDisplay}": ${fullPaths.join(", ")}.`,
          suggestion: `Keep a single canonical casing instead of: ${sorted.join(", ")}`,
          fix: {
            description: `Resolve case collision in "${dirDisplay}" between: ${sorted.join(", ")}.`,
            safety: "review-required",
            location: null,
          },
        });
      }
    }
  },
};

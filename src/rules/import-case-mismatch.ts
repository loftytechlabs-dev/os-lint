import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import { extractImports } from "../parsers/imports.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);

export const importCaseMismatchRule: Rule = {
  meta: {
    id: "import-case-mismatch",
    title: "Detect relative import paths whose casing differs from actual files",
    category: "imports",
    defaultSeverity: "warning",
    platforms: ["linux"],
    description:
      "Checks static imports, dynamic imports, re-exports, and CommonJS require calls against actual directory entries to catch case mismatches.",
    rationale:
      "Relative imports with wrong casing succeed on case-insensitive macOS and Windows machines but fail with MODULE_NOT_FOUND on case-sensitive Linux filesystems and CI/CD containers.",
    remediation: "Update the import specifier to match the exact casing on disk.",
    fixSafety: "safe",
    mandatory: true,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;

    const content = await context.readTextFile(file.relativePath);
    if (content === null) return;

    const imports = extractImports(content);
    if (imports.length === 0) return;

    const lineIndex = await context.getLineIndex(file.relativePath);
    if (!lineIndex) return;

    for (const imp of imports) {
      const res = context.resolveImport(file.relativePath, imp.specifier);
      if (res.status !== "case-mismatch" || !res.actualImportSpecifier) {
        continue;
      }

      const loc = offsetToLocation(lineIndex, imp.specifierOffset);
      context.report({
        platforms: ["linux"],
        file: file.relativePath,
        location: loc,
        expression: imp.specifier,
        message: `Import path casing differs from filesystem entry. Imported "${imp.specifier}", actual "${res.actualImportSpecifier}".`,
        remediation: `Change "${imp.specifier}" to "${res.actualImportSpecifier}".`,
        suggestion: res.actualImportSpecifier,
        fix: {
          description: `Update import specifier from "${imp.specifier}" to "${res.actualImportSpecifier}".`,
          replacement: res.actualImportSpecifier,
          safety: "safe",
          location: loc,
        },
      });
    }
  },
};

import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import {
  extractStringLiterals,
  hasNearbyPlatformGuard,
  maskCommentsPreserveOffsets,
} from "../parsers/code-patterns.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);
const MAC_USER_PATH_RE = /^\/Users\/[^/\s]+\/.+/;
const LINUX_USER_PATH_RE = /^\/home\/[^/\s]+\/.+/;
const WIN_ABS_USER_PATH_RE = /^[A-Za-z]:(?:\\|\/)(?:Users|Documents and Settings)(?:\\|\/)[^\\/\s]+(?:\\|\/).+/i;
const WIN_DRIVE_PATH_RE = /^[A-Za-z]:(?:\\|\/)[^\\/\s].+/;

export const noHardcodedAbsolutePathsRule: Rule = {
  meta: {
    id: "no-hardcoded-absolute-paths",
    title: "Warn on hardcoded user-specific or machine-specific filesystem paths",
    category: "code",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Uses lightweight lexical scanning of JS/TS string literals to detect hardcoded user home paths (/Users/..., /home/..., C:\\Users\\...) and drive-letter paths.",
    rationale:
      "Machine-specific absolute paths break across developer workstations, CI runners, and other operating systems.",
    remediation:
      "Use relative paths from `process.cwd()`, `import.meta.url`, `__dirname`, `os.homedir()`, or environment configuration.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;
    const masked = await context.getMaskedSource(file.relativePath);
    if (masked === null) return;

    const literals = extractStringLiterals(masked);
    if (literals.length === 0) return;

    for (const lit of literals) {
      const val = lit.value;
      if (/^[a-z]+:\/\//i.test(val)) continue;

      if (
        !MAC_USER_PATH_RE.test(val) &&
        !LINUX_USER_PATH_RE.test(val) &&
        !WIN_ABS_USER_PATH_RE.test(val) &&
        !WIN_DRIVE_PATH_RE.test(val)
      ) {
        continue;
      }
      if (hasNearbyPlatformGuard(masked, lit.quoteOffset)) continue;

      const lineIndex = await context.getLineIndex(file.relativePath);
      if (!lineIndex) continue;
      const loc = offsetToLocation(lineIndex, lit.quoteOffset);
      context.report({
        platforms: ["windows", "linux", "macos"],
        file: file.relativePath,
        location: loc,
        expression: val,
        message: `Hardcoded absolute path "${val}" will fail on other machines and operating systems.`,
        remediation:
          "Resolve paths dynamically using `path.resolve()`, `os.homedir()`, or configuration.",
        suggestion: "Use `os.homedir()` or `path.resolve()` instead of a hardcoded path.",
        fix: {
          description: "Replace hardcoded absolute path with dynamic path resolution.",
          safety: "review-required",
          location: loc,
        },
      });
    }
  },
};

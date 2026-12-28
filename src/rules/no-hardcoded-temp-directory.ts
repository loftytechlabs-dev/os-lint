import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import {
  extractStringLiterals,
  hasNearbyPlatformGuard,
  maskCommentsPreserveOffsets,
} from "../parsers/code-patterns.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);
const UNIX_TEMP_RE = /^\/(?:tmp|var\/tmp)(?:\/.*)?$/;
const WIN_TEMP_RE = /^[A-Za-z]:(?:\\|\/)(?:Windows(?:\\|\/))?Temp(?:(?:\\|\/).*)?$/i;

export const noHardcodedTempDirectoryRule: Rule = {
  meta: {
    id: "no-hardcoded-temp-directory",
    title: "Warn on hardcoded temporary directory paths",
    category: "code",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects hardcoded `/tmp`, `/var/tmp`, or `C:\\Windows\\Temp` string literals in JS/TS source files.",
    rationale:
      "`/tmp` does not exist on Windows, and `C:\\Windows\\Temp` does not exist on Unix or may not be writable.",
    remediation: "Use `os.tmpdir()` combined with `path.join()`.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;
    const masked = await context.getMaskedSource(file.relativePath);
    if (masked === null) return;

    const literals = extractStringLiterals(masked);
    for (const lit of literals) {
      const val = lit.value;
      let platforms: readonly ("windows" | "linux" | "macos")[] | null = null;
      if (UNIX_TEMP_RE.test(val)) {
        platforms = ["windows"];
      } else if (WIN_TEMP_RE.test(val)) {
        platforms = ["linux", "macos"];
      }
      if (!platforms) continue;
      if (hasNearbyPlatformGuard(masked, lit.quoteOffset)) continue;

      const lineIndex = await context.getLineIndex(file.relativePath);
      if (!lineIndex) continue;
      const loc = offsetToLocation(lineIndex, lit.quoteOffset);
      context.report({
        platforms,
        file: file.relativePath,
        location: loc,
        expression: val,
        message: `Hardcoded temporary directory "${val}" is not portable across operating systems.`,
        remediation: "Use `os.tmpdir()` from `node:os` with `path.join()`.",
        suggestion: "path.join(os.tmpdir(), ...)",
        fix: {
          description: "Replace hardcoded temp path with `os.tmpdir()`.",
          safety: "review-required",
          location: loc,
        },
      });
    }
  },
};

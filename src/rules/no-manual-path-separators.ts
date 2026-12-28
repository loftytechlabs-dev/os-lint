import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import { hasNearbyPlatformGuard, maskCommentsPreserveOffsets } from "../parsers/code-patterns.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);

const MANUAL_PATH_CONCAT_RE =
  /\b(?:__dirname|__filename|process\.cwd\s*\(\s*\)|os\.homedir\s*\(\s*\)|os\.tmpdir\s*\(\s*\))\s*\+\s*['"`](?:\/|\\)/g;
const MANUAL_TEMPLATE_PATH_RE =
  /`\$\{(?:__dirname|process\.cwd\s*\(\s*\)|os\.homedir\s*\(\s*\)|os\.tmpdir\s*\(\s*\))\}(?:\/|\\\\)[^`]*`/g;
const PATH_SPLIT_SEP_RE =
  /\b(?:filePath|dirPath|fullPath|targetPath|resolvedPath|__dirname|__filename)\s*\.\s*split\s*\(\s*(['"])(?:\\|\/)\1\s*\)/g;

export const noManualPathSeparatorsRule: Rule = {
  meta: {
    id: "no-manual-path-separators",
    title: "Warn on manual filesystem path separator concatenation or splitting",
    category: "code",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Uses lightweight lexical scanning to detect manual string concatenation with `__dirname`, `process.cwd()`, `os.homedir()`, or `os.tmpdir()`, and hardcoded `.split('/')` or `.split('\\\\')` on path variables.",
    rationale:
      "Manual `/` or `\\` concatenation and splitting can produce malformed paths or fail when parsing Windows backslashes vs POSIX forward slashes.",
    remediation: "Use `node:path` (`path.join`, `path.resolve`, `path.sep`) instead of manual separators.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;
    const masked = await context.getMaskedSource(file.relativePath);
    if (masked === null) return;

    const patterns: Array<{ re: RegExp; msg: string; suggestion: string }> = [
      {
        re: MANUAL_PATH_CONCAT_RE,
        msg: "Manual path separator concatenation detected; Windows uses `\\` while POSIX uses `/`.",
        suggestion: "Use `path.join(...)` or `path.resolve(...)`.",
      },
      {
        re: MANUAL_TEMPLATE_PATH_RE,
        msg: "Template literal constructs a filesystem path with a hardcoded separator.",
        suggestion: "Use `path.join(...)` instead of template string concatenation.",
      },
      {
        re: PATH_SPLIT_SEP_RE,
        msg: "Splitting a filesystem path on a hardcoded separator fails when paths use the opposite OS separator.",
        suggestion: "Split using `path.sep` or normalize with `path.parse()`.",
      },
    ];

    for (const { re, msg, suggestion } of patterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(masked)) !== null) {
        if (hasNearbyPlatformGuard(masked, m.index)) continue;
        const lineIndex = await context.getLineIndex(file.relativePath);
        if (!lineIndex) continue;
        const loc = offsetToLocation(lineIndex, m.index);
        context.report({
          platforms: ["windows", "linux", "macos"],
          file: file.relativePath,
          location: loc,
          expression: m[0],
          message: msg,
          remediation: suggestion,
          suggestion,
          fix: {
            description: suggestion,
            safety: "review-required",
            location: loc,
          },
        });
      }
    }
  },
};

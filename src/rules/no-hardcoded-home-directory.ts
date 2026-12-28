import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import { hasNearbyPlatformGuard, maskCommentsPreserveOffsets } from "../parsers/code-patterns.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);
const UNGUARDED_HOME_ENV_RE =
  /\bprocess\.env\.(HOME|USERPROFILE)\b(?!\s*(?:\|\||\?\?))/g;
const FS_TILDE_RE =
  /\b(?:readFile|readFileSync|writeFile|writeFileSync|stat|statSync|access|accessSync|mkdir|mkdirSync|existsSync)\s*\(\s*(['"`])~\/[^'"`]*\1/g;

export const noHardcodedHomeDirectoryRule: Rule = {
  meta: {
    id: "no-hardcoded-home-directory",
    title: "Warn on unportable home directory lookups",
    category: "code",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects unguarded `process.env.HOME` or `process.env.USERPROFILE` access without fallback and `~/` paths passed directly to Node `fs` APIs.",
    rationale:
      "`process.env.HOME` is often undefined on Windows, `USERPROFILE` is undefined on Unix, and Node.js `fs` APIs never expand `~/`.",
    remediation: "Use `os.homedir()` from `node:os`.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;
    const masked = await context.getMaskedSource(file.relativePath);
    if (masked === null) return;

    UNGUARDED_HOME_ENV_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = UNGUARDED_HOME_ENV_RE.exec(masked)) !== null) {
      if (hasNearbyPlatformGuard(masked, m.index)) continue;
      const lineStart = masked.lastIndexOf("\n", m.index) + 1;
      const lineEnd = masked.indexOf("\n", m.index);
      const lineText = masked.slice(lineStart, lineEnd === -1 ? masked.length : lineEnd);
      if (lineText.includes("HOME") && lineText.includes("USERPROFILE")) continue;

      const lineIndex = await context.getLineIndex(file.relativePath);
      if (!lineIndex) continue;
      const varName = m[1]!;
      const loc = offsetToLocation(lineIndex, m.index);
      context.report({
        platforms: varName === "HOME" ? ["windows"] : ["linux", "macos"],
        file: file.relativePath,
        location: loc,
        expression: m[0],
        message: `\`process.env.${varName}\` is not reliably set across all operating systems.`,
        remediation: "Use `os.homedir()` from `node:os`.",
        suggestion: "os.homedir()",
        fix: {
          description: `Replace \`process.env.${varName}\` with \`os.homedir()\`.`,
          replacement: "os.homedir()",
          safety: "review-required",
          location: loc,
        },
      });
    }

    FS_TILDE_RE.lastIndex = 0;
    while ((m = FS_TILDE_RE.exec(masked)) !== null) {
      const lineIndex = await context.getLineIndex(file.relativePath);
      if (!lineIndex) continue;
      const loc = offsetToLocation(lineIndex, m.index);
      context.report({
        platforms: ["windows", "linux", "macos"],
        file: file.relativePath,
        location: loc,
        expression: m[0],
        message: "Node.js `fs` functions do not expand `~/` home directory syntax.",
        remediation: "Construct the path using `path.join(os.homedir(), ...)`.",
        suggestion: "path.join(os.homedir(), ...)",
        fix: {
          description: "Replace `~/` path in fs call with `path.join(os.homedir(), ...)`.",
          safety: "review-required",
          location: loc,
        },
      });
    }
  },
};

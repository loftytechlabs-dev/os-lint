import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import { hasNearbyPlatformGuard, maskCommentsPreserveOffsets } from "../parsers/code-patterns.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);

const EXEC_CALL_RE =
  /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(\s*(['"`])([^'"`\n]+)\1/g;

const WIN_ONLY_BINS = new Set([
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh.exe",
  "xcopy",
  "robocopy",
  "wmic",
]);

const UNIX_ONLY_BINS = new Set([
  "sh",
  "/bin/sh",
  "/bin/bash",
  "bash",
  "zsh",
  "rm",
  "chmod",
  "chown",
  "grep",
  "sed",
  "awk",
  "ln",
  "which",
  "sudo",
]);

export const noPlatformSpecificExecutableRule: Rule = {
  meta: {
    id: "no-platform-specific-executable",
    title: "Warn on unguarded execution of platform-specific binaries",
    category: "code",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects unguarded child_process invocations targeting Windows-only (.exe, .bat, .cmd, cmd.exe, powershell) or Unix-only (/bin/sh, bash, rm, chmod, grep, sudo) executables.",
    rationale:
      "Spawning OS-specific executables without a `process.platform` check fails with ENOENT on other operating systems.",
    remediation:
      "Guard OS-specific binary names with `process.platform === 'win32'` or replace them with cross-platform Node.js APIs.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;
    const masked = await context.getMaskedSource(file.relativePath);
    if (masked === null) return;

    EXEC_CALL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = EXEC_CALL_RE.exec(masked)) !== null) {
      if (hasNearbyPlatformGuard(masked, m.index)) continue;
      const cmdStr = m[2]!.trim();
      const firstToken = cmdStr.split(/\s+/)[0] ?? "";
      const lower = firstToken.toLowerCase();

      if (WIN_ONLY_BINS.has(lower) || /\.(?:exe|bat|cmd)$/i.test(lower)) {
        const lineIndex = await context.getLineIndex(file.relativePath);
        if (!lineIndex) continue;
        const loc = offsetToLocation(lineIndex, m.index);
        context.report({
          platforms: ["linux", "macos"],
          file: file.relativePath,
          location: loc,
          expression: m[0],
          message: `Unguarded execution of Windows-specific executable "${firstToken}".`,
          remediation:
            "Guard with `process.platform === 'win32'` or replace with a cross-platform Node.js implementation.",
          suggestion: "Add a `process.platform` guard or use Node.js APIs.",
          fix: {
            description: `Guard "${firstToken}" with a \`process.platform\` check.`,
            safety: "review-required",
            location: loc,
          },
        });
      } else if (UNIX_ONLY_BINS.has(lower)) {
        const lineIndex = await context.getLineIndex(file.relativePath);
        if (!lineIndex) continue;
        const loc = offsetToLocation(lineIndex, m.index);
        context.report({
          platforms: ["windows"],
          file: file.relativePath,
          location: loc,
          expression: m[0],
          message: `Unguarded execution of Unix-specific executable "${firstToken}".`,
          remediation:
            "Guard with `process.platform !== 'win32'` or replace with cross-platform Node.js APIs.",
          suggestion: "Replace with Node.js APIs or guard with `process.platform`.",
          fix: {
            description: `Guard "${firstToken}" with a \`process.platform\` check.`,
            safety: "review-required",
            location: loc,
          },
        });
      }
    }
  },
};

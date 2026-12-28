import { SCRIPT_EXTENSIONS } from "../core/resolver.js";
import { hasNearbyPlatformGuard, maskCommentsPreserveOffsets } from "../parsers/code-patterns.js";
import { parseShellScript } from "../parsers/shell.js";
import type { Rule } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

const TARGET_EXTS = new Set<string>(SCRIPT_EXTENSIONS);
const EXEC_STRING_RE = /\b(?:exec|execSync)\s*\(\s*(['"`])([^'"`\n]+)\1/g;
const SPAWN_CMD_SHIM_RE =
  /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*(['"])(npm|npx|yarn|pnpm)\1\s*(?:,\s*\[[^\]]*\])?\s*(?:,\s*(\{[^}]*\}))?\s*\)/g;

export const noUnportableChildProcessRule: Rule = {
  meta: {
    id: "no-unportable-child-process",
    title: "Warn on shell-dependent child_process execution patterns",
    category: "code",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects `exec`/`execSync` calls using POSIX shell syntax and `spawn`/`execFile` calls invoking package manager `.cmd` shims (npm, npx, yarn, pnpm) on Windows without `shell: true` or platform handling.",
    rationale:
      "`exec` invokes `/bin/sh` on Unix and `cmd.exe` on Windows, while `spawn('npm', ...)` fails with ENOENT/EINVAL on Windows unless `.cmd` or `shell: true` is handled.",
    remediation:
      "Use `execFile`/`spawn` with explicit argument arrays, or resolve Windows `.cmd` shims via `process.platform === 'win32'`.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!TARGET_EXTS.has(file.extension)) return;
    const masked = await context.getMaskedSource(file.relativePath);
    if (masked === null) return;

    EXEC_STRING_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = EXEC_STRING_RE.exec(masked)) !== null) {
      if (hasNearbyPlatformGuard(masked, m.index)) continue;
      const cmdText = m[2]!;
      const parsed = parseShellScript(cmdText);
      const hasInlineEnv = parsed.commands.some((c) => c.envAssignments.length > 0);
      const hasPosixExpansion = parsed.expansions.length > 0;
      if (hasInlineEnv || hasPosixExpansion) {
        const lineIndex = await context.getLineIndex(file.relativePath);
        if (!lineIndex) continue;
        const loc = offsetToLocation(lineIndex, m.index);
        context.report({
          platforms: ["windows"],
          file: file.relativePath,
          location: loc,
          expression: m[0],
          message:
            "`exec`/`execSync` command uses POSIX shell syntax (inline env assignment or expansion) that fails in Windows `cmd.exe`.",
          remediation:
            "Use `execFile` or `spawn` with the `env` option (`{ env: { ...process.env, KEY: 'val' } }`) instead of shell syntax.",
          suggestion: "Use `spawn`/`execFile` with `{ env: ... }`.",
          fix: {
            description: "Pass environment variables via `child_process` `env` option instead of shell syntax.",
            safety: "review-required",
            location: loc,
          },
        });
      }
    }

    SPAWN_CMD_SHIM_RE.lastIndex = 0;
    while ((m = SPAWN_CMD_SHIM_RE.exec(masked)) !== null) {
      if (hasNearbyPlatformGuard(masked, m.index)) continue;
      const cmdName = m[2]!;
      const optionsText = m[3] ?? "";
      if (/\bshell\s*:\s*true\b/.test(optionsText)) continue;

      const lineIndex = await context.getLineIndex(file.relativePath);
      if (!lineIndex) continue;
      const loc = offsetToLocation(lineIndex, m.index);
      context.report({
        platforms: ["windows"],
        file: file.relativePath,
        location: loc,
        expression: m[0],
        message: `Spawning "${cmdName}" directly without \`.cmd\` or \`shell: true\` fails on Windows because Windows package manager binaries are \`.cmd\` batch shims.`,
        remediation: `Use \`process.platform === 'win32' ? '${cmdName}.cmd' : '${cmdName}'\` (with \`shell: true\` if required on modern Node) or invoke the underlying Node entrypoint directly.`,
        suggestion: `process.platform === "win32" ? "${cmdName}.cmd" : "${cmdName}"`,
        fix: {
          description: `Resolve "${cmdName}.cmd" on Windows or set \`shell: true\` carefully.`,
          safety: "review-required",
          location: loc,
        },
      });
    }
  },
};

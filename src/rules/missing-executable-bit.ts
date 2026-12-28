import type { Rule } from "../types.js";
import { NodeFileSystem } from "../utils/filesystem.js";
import { dirnamePosix, joinPosix, resolvePosixRelative } from "../utils/paths.js";

const SCRIPT_FILE_EXTS = new Set([".sh", ".bash", ".js", ".mjs", ".cjs", ".py"]);

export const missingExecutableBitRule: Rule = {
  meta: {
    id: "missing-executable-bit",
    title: "Warn on executable scripts and package.json bin targets missing +x permissions",
    category: "repository",
    defaultSeverity: "warning",
    platforms: ["linux", "macos"],
    description:
      "Detects shebang scripts and files referenced by `package.json` `bin` entries that lack executable permission bits (`0o111`) when scanned on POSIX filesystems.",
    rationale:
      "Files created on Windows often lack POSIX executable permissions when committed, causing `Permission denied` errors on Linux/macOS CI and installed npm binaries.",
    remediation: "Run `chmod +x <file>` and `git update-index --chmod=+x <file>`.",
    fixSafety: "review-required",
    mandatory: false,
  },
  async run(context) {
    // Windows NTFS does not maintain POSIX +x mode bits; avoid false positives when
    // scanning real Windows filesystems (virtual FS tests still run on all OSes).
    if (context.fs instanceof NodeFileSystem && process.platform === "win32") {
      return;
    }

    const binTargets = new Set<string>();
    for (const pkg of context.index.packageJsons) {
      if (!pkg.parsed) continue;
      const pkgDir = dirnamePosix(pkg.relativePath);
      const bin = pkg.parsed["bin"];
      if (typeof bin === "string") {
        const resolved = resolvePosixRelative(pkgDir, bin);
        if (resolved) binTargets.add(resolved);
      } else if (bin && typeof bin === "object" && !Array.isArray(bin)) {
        for (const val of Object.values(bin as Record<string, unknown>)) {
          if (typeof val === "string") {
            const resolved = resolvePosixRelative(pkgDir, val);
            if (resolved) binTargets.add(resolved);
          }
        }
      }
    }

    for (const file of context.index.files) {
      const isBinTarget = binTargets.has(file.relativePath);
      if (!isBinTarget && !SCRIPT_FILE_EXTS.has(file.extension)) continue;

      const hasExecBit = (file.mode & 0o111) !== 0;
      if (hasExecBit) continue;

      const content = await context.readTextFile(file.relativePath);
      if (content === null) continue;
      const hasShebang = content.startsWith("#!");
      if (!isBinTarget && !hasShebang) continue;

      const targetRel = joinPosix(file.relativePath);
      context.report({
        platforms: ["linux", "macos"],
        file: file.relativePath,
        location: hasShebang ? { line: 1, column: 1 } : null,
        expression: isBinTarget ? `bin -> ${targetRel}` : content.split(/\r?\n/, 1)[0] ?? file.name,
        message: "Executable script or `package.json` bin file lacks POSIX executable permission (+x).",
        remediation: `Run \`chmod +x ${targetRel}\` and \`git update-index --chmod=+x ${targetRel}\`.`,
        suggestion: `chmod +x ${targetRel}`,
        fix: {
          description: `Add POSIX executable permission to "${targetRel}".`,
          safety: "review-required",
          location: null,
        },
      });
    }
  },
};

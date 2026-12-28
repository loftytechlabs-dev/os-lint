import { parsePackageJsonDetails } from "../parsers/package-json.js";
import type { Rule, TargetPlatform } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

interface KnownOsPackage {
  supportedPlatforms: readonly TargetPlatform[];
  message: string;
}

const KNOWN_PLATFORM_PACKAGES: Readonly<Record<string, KnownOsPackage>> = {
  fsevents: {
    supportedPlatforms: ["macos"],
    message:
      "`fsevents` only compiles on macOS; placing it in `dependencies` or `devDependencies` instead of `optionalDependencies` breaks installs on Windows and Linux.",
  },
  "win32-api": {
    supportedPlatforms: ["windows"],
    message: "`win32-api` is Windows-only and should be optional or dynamically loaded on non-Windows platforms.",
  },
  winreg: {
    supportedPlatforms: ["windows"],
    message: "`winreg` targets the Windows Registry and is non-functional on Linux and macOS.",
  },
  "registry-js": {
    supportedPlatforms: ["windows"],
    message: "`registry-js` is a Windows-only native module.",
  },
  "node-powershell": {
    supportedPlatforms: ["windows"],
    message: "`node-powershell` relies on Windows PowerShell unless PowerShell Core is installed cross-platform.",
  },
  "windows-shortcuts": {
    supportedPlatforms: ["windows"],
    message: "`windows-shortcuts` only operates on Windows `.lnk` files.",
  },
  "unix-dgram": {
    supportedPlatforms: ["linux", "macos"],
    message: "`unix-dgram` is a POSIX Unix-domain datagram native module and fails to build on Windows.",
  },
  inotify: {
    supportedPlatforms: ["linux"],
    message: "`inotify` is Linux-only and fails to build on Windows and macOS.",
  },
  systemd: {
    supportedPlatforms: ["linux"],
    message: "`systemd` bindings only support Linux.",
  },
};

const NODE_OS_TO_TARGET: Readonly<Record<string, TargetPlatform>> = {
  win32: "windows",
  linux: "linux",
  darwin: "macos",
};

export const platformSpecificDependencyRule: Rule = {
  meta: {
    id: "platform-specific-dependency",
    title: "Warn on OS-restricted package.json fields or platform-locked dependencies",
    category: "repository",
    defaultSeverity: "warning",
    platforms: ["windows", "linux", "macos"],
    description:
      "Detects known OS-specific packages in `dependencies`/`devDependencies` (instead of `optionalDependencies`) and `package.json` `os` restrictions that exclude configured target platforms.",
    rationale:
      "Platform-specific native packages placed in required dependencies cause `npm install` EBADPLATFORM or native build failures on other operating systems.",
    remediation:
      "Move OS-specific dependencies to `optionalDependencies` and verify `package.json` `os` filters match your supported platforms.",
    fixSafety: "review-required",
    mandatory: false,
  },
  run(context) {
    const targets = new Set(context.config.platforms);

    for (const pkg of context.index.packageJsons) {
      if (!pkg.parsed) continue;
      const details = parsePackageJsonDetails(pkg);

      // Check `os` field in package.json
      const osField = pkg.parsed["os"];
      if (Array.isArray(osField)) {
        const allowed = new Set<TargetPlatform>();
        const blocked = new Set<TargetPlatform>();
        for (const item of osField) {
          if (typeof item !== "string") continue;
          if (item.startsWith("!")) {
            const mapped = NODE_OS_TO_TARGET[item.slice(1)];
            if (mapped) blocked.add(mapped);
          } else {
            const mapped = NODE_OS_TO_TARGET[item];
            if (mapped) allowed.add(mapped);
          }
        }
        const excludedTargets = context.config.platforms.filter((p) => {
          if (blocked.has(p)) return true;
          if (allowed.size > 0 && !allowed.has(p)) return true;
          return false;
        });

        if (excludedTargets.length > 0) {
          const offset = details.osFieldOffset?.keyOffset ?? 0;
          const loc = offsetToLocation(pkg.lineIndex, offset);
          context.report({
            platforms: excludedTargets,
            file: pkg.relativePath,
            location: loc,
            expression: `"os": ${JSON.stringify(osField)}`,
            message: `package.json \`os\` restriction excludes target platform(s): ${excludedTargets.join(", ")}.`,
            remediation: "Update `os` in package.json if those platforms should be supported.",
            suggestion: "Review `os` constraints in package.json.",
            fix: {
              description: "Review `os` compatibility field in package.json.",
              safety: "review-required",
              location: loc,
            },
          });
        }
      }

      // Check dependencies and devDependencies (intentionally ignore optionalDependencies)
      for (const section of ["dependencies", "devDependencies"] as const) {
        const depsObj = pkg.parsed[section];
        if (!depsObj || typeof depsObj !== "object" || Array.isArray(depsObj)) continue;

        for (const depName of Object.keys(depsObj as Record<string, unknown>)) {
          const info = KNOWN_PLATFORM_PACKAGES[depName];
          if (!info) continue;

          const missingTargets = Array.from(targets).filter(
            (t) => !info.supportedPlatforms.includes(t)
          );
          if (missingTargets.length === 0) continue;

          const offset = details.dependencyOffsets.get(`${section}:${depName}`)?.keyOffset ?? 0;
          const loc = offsetToLocation(pkg.lineIndex, offset);
          context.report({
            platforms: missingTargets,
            file: pkg.relativePath,
            location: loc,
            expression: `"${depName}"`,
            message: info.message,
            remediation: `Move "${depName}" to \`optionalDependencies\` or replace with a cross-platform library.`,
            suggestion: `Move "${depName}" from "${section}" to "optionalDependencies".`,
            fix: {
              description: `Move "${depName}" to \`optionalDependencies\`.`,
              safety: "review-required",
              location: loc,
            },
          });
        }
      }
    }
  },
};

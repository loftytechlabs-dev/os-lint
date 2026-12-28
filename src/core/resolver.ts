import type { DirectoryEntry, ImportResolution, ProjectIndex } from "../types.js";
import { dirnamePosix, toPosixPath } from "../utils/paths.js";

export const SCRIPT_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
] as const;

const TS_MAPPING_BY_EXT: Readonly<Record<string, readonly string[]>> = {
  ".js": [".js", ".ts", ".tsx"],
  ".jsx": [".jsx", ".tsx"],
  ".mjs": [".mjs", ".mts"],
  ".cjs": [".cjs", ".cts"],
};

export interface ImportResolver {
  resolve(fromFileRelative: string, specifier: string): ImportResolution;
}

interface DirLookup {
  exactChildren: ReadonlySet<string>;
  lowerChildren: ReadonlyMap<string, readonly string[]>;
  entry: DirectoryEntry;
}

export function createImportResolver(index: ProjectIndex): ImportResolver {
  const dirCache = new Map<string, DirLookup>();
  const resolutionCache = new Map<string, ImportResolution>();

  function getDirLookup(dirRel: string): DirLookup | undefined {
    let cached = dirCache.get(dirRel);
    if (cached) return cached;

    const entry = index.directoryMap.get(dirRel);
    if (!entry) return undefined;

    const exactChildren = new Set<string>(entry.children);
    const lowerMap = new Map<string, string[]>();
    for (const child of entry.children) {
      const low = child.toLowerCase();
      const arr = lowerMap.get(low);
      if (arr) {
        arr.push(child);
      } else {
        lowerMap.set(low, [child]);
      }
    }

    cached = { exactChildren, lowerChildren: lowerMap, entry };
    dirCache.set(dirRel, cached);
    return cached;
  }

  function resolveSegment(
    currentDir: string,
    segment: string
  ): { status: "exact"; actual: string } | { status: "case-mismatch"; actual: string } | { status: "ambiguous"; candidates: readonly string[] } | { status: "missing" } {
    const lookup = getDirLookup(currentDir);
    if (!lookup) return { status: "missing" };

    if (lookup.exactChildren.has(segment)) {
      return { status: "exact", actual: segment };
    }

    const matches = lookup.lowerChildren.get(segment.toLowerCase());
    if (!matches || matches.length === 0) {
      return { status: "missing" };
    }
    if (matches.length > 1) {
      return { status: "ambiguous", candidates: matches };
    }
    return { status: "case-mismatch", actual: matches[0]! };
  }

  function tryResolveFileCandidate(
    dirRel: string,
    baseName: string,
    prefixExact: boolean,
    prefixSegments: readonly string[]
  ): { status: "exact" | "case-mismatch" | "ambiguous"; resolvedRel?: string; actualFile?: string; candidates?: string[] } | null {
    const lookup = getDirLookup(dirRel);
    if (!lookup) return null;

    // 1. Direct exact file match
    if (lookup.exactChildren.has(baseName)) {
      const type = lookup.entry.childTypes.get(baseName);
      if (type === "file") {
        const rel = [...prefixSegments, baseName].join("/");
        return {
          status: prefixExact ? "exact" : "case-mismatch",
          resolvedRel: rel,
          actualFile: baseName,
        };
      }
    }

    // 2. Direct case-insensitive file match
    const directMatches = (lookup.lowerChildren.get(baseName.toLowerCase()) ?? []).filter(
      (c) => lookup.entry.childTypes.get(c) === "file"
    );
    if (directMatches.length > 1) {
      return { status: "ambiguous", candidates: directMatches };
    }
    if (directMatches.length === 1) {
      const actual = directMatches[0]!;
      const rel = [...prefixSegments, actual].join("/");
      return {
        status: "case-mismatch",
        resolvedRel: rel,
        actualFile: actual,
      };
    }

    // 3. TS-to-JS extension mapping (e.g. import "./foo.js" -> "foo.ts" or "foo.tsx")
    const dotIdx = baseName.lastIndexOf(".");
    if (dotIdx > 0) {
      const stem = baseName.slice(0, dotIdx);
      const ext = baseName.slice(dotIdx).toLowerCase();
      const mappedExts = TS_MAPPING_BY_EXT[ext];
      if (mappedExts) {
        // Exact stem first
        for (const candidateExt of mappedExts) {
          const cand = stem + candidateExt;
          if (lookup.exactChildren.has(cand) && lookup.entry.childTypes.get(cand) === "file") {
            const rel = [...prefixSegments, cand].join("/");
            return {
              status: prefixExact ? "exact" : "case-mismatch",
              resolvedRel: rel,
              actualFile: cand,
            };
          }
        }
        // Case-insensitive stem match
        const ciCandidates: string[] = [];
        for (const candidateExt of mappedExts) {
          const candLower = (stem + candidateExt).toLowerCase();
          const hits = (lookup.lowerChildren.get(candLower) ?? []).filter(
            (c) => lookup.entry.childTypes.get(c) === "file"
          );
          ciCandidates.push(...hits);
        }
        if (ciCandidates.length > 1) {
          return { status: "ambiguous", candidates: ciCandidates };
        }
        if (ciCandidates.length === 1) {
          const actual = ciCandidates[0]!;
          const rel = [...prefixSegments, actual].join("/");
          return {
            status: "case-mismatch",
            resolvedRel: rel,
            actualFile: actual,
          };
        }
      }
    }

    // 4. Extensionless import (e.g. "./Header" -> "Header.tsx")
    for (const ext of SCRIPT_EXTENSIONS) {
      const cand = baseName + ext;
      if (lookup.exactChildren.has(cand) && lookup.entry.childTypes.get(cand) === "file") {
        const rel = [...prefixSegments, cand].join("/");
        return {
          status: prefixExact ? "exact" : "case-mismatch",
          resolvedRel: rel,
          actualFile: cand,
        };
      }
    }
    const ciExtMatches: string[] = [];
    for (const ext of SCRIPT_EXTENSIONS) {
      const candLower = (baseName + ext).toLowerCase();
      const hits = (lookup.lowerChildren.get(candLower) ?? []).filter(
        (c) => lookup.entry.childTypes.get(c) === "file"
      );
      ciExtMatches.push(...hits);
    }
    if (ciExtMatches.length > 1) {
      return { status: "ambiguous", candidates: ciExtMatches };
    }
    if (ciExtMatches.length === 1) {
      const actual = ciExtMatches[0]!;
      const rel = [...prefixSegments, actual].join("/");
      return {
        status: "case-mismatch",
        resolvedRel: rel,
        actualFile: actual,
      };
    }

    return null;
  }

  function resolveUncached(fromFileRelative: string, rawSpecifier: string): ImportResolution {
    const specifier = toPosixPath(rawSpecifier);
    // Strip query/hash (e.g. "./style.css?inline")
    const cleanSpec = specifier.split(/[?#]/, 1)[0] ?? specifier;

    if (!cleanSpec.startsWith("./") && !cleanSpec.startsWith("../") && cleanSpec !== "." && cleanSpec !== "..") {
      return { status: "external" };
    }

    const fromDir = dirnamePosix(fromFileRelative);
    const fromSegments = fromDir === "" ? [] : fromDir.split("/").filter(Boolean);
    const specSegments = cleanSpec.split("/");

    // Walk segments step-by-step against actual filesystem directory tree
    const resolvedDirs: string[] = [...fromSegments];
    const dirOutputSegments: string[] = [];
    let allDirsExact = true;

    const rawNonEmptySegments: string[] = [];
    for (const seg of specSegments) {
      if (seg === "" || seg === ".") continue;
      rawNonEmptySegments.push(seg);
    }

    // Special case: "." or ".." or "./" -> directory index resolution
    if (rawNonEmptySegments.length === 0) {
      const targetDir = resolvedDirs.join("/");
      const indexHit = tryResolveFileCandidate(targetDir, "index", true, resolvedDirs);
      if (!indexHit) return { status: "missing" };
      if (indexHit.status === "ambiguous") {
        return { status: "ambiguous", ...(indexHit.candidates ? { candidates: indexHit.candidates } : {}) };
      }
      return {
        status: indexHit.status === "exact" ? "resolved" : "case-mismatch",
        ...(indexHit.resolvedRel ? { resolvedRelativePath: indexHit.resolvedRel } : {}),
      };
    }

    // Resolve intermediate directory segments (all except possibly the last)
    for (let i = 0; i < rawNonEmptySegments.length - 1; i++) {
      const seg = rawNonEmptySegments[i]!;
      if (seg === "..") {
        if (resolvedDirs.length === 0) {
          return { status: "missing" };
        }
        resolvedDirs.pop();
        dirOutputSegments.push("..");
        continue;
      }
      const currentDir = resolvedDirs.join("/");
      const segRes = resolveSegment(currentDir, seg);
      if (segRes.status === "missing") return { status: "missing" };
      if (segRes.status === "ambiguous") {
        return { status: "ambiguous", candidates: segRes.candidates };
      }
      if (segRes.status === "case-mismatch") {
        allDirsExact = false;
      }
      resolvedDirs.push(segRes.actual);
      dirOutputSegments.push(segRes.actual);
    }

    const lastSeg = rawNonEmptySegments[rawNonEmptySegments.length - 1]!;
    if (lastSeg === "..") {
      if (resolvedDirs.length === 0) return { status: "missing" };
      resolvedDirs.pop();
      dirOutputSegments.push("..");
      const targetDir = resolvedDirs.join("/");
      const indexHit = tryResolveFileCandidate(targetDir, "index", allDirsExact, resolvedDirs);
      if (!indexHit) return { status: "missing" };
      if (indexHit.status === "ambiguous") {
        return { status: "ambiguous", ...(indexHit.candidates ? { candidates: indexHit.candidates } : {}) };
      }
      const prefix = dirOutputSegments.join("/");
      const suggested = prefix ? `${prefix}/${indexHit.actualFile ?? "index"}` : `./${indexHit.actualFile ?? "index"}`;
      return {
        status: indexHit.status === "exact" ? "resolved" : "case-mismatch",
        ...(indexHit.resolvedRel ? { resolvedRelativePath: indexHit.resolvedRel } : {}),
        actualImportSpecifier: suggested,
      };
    }

    const targetParentDir = resolvedDirs.join("/");
    const endsWithSlash = cleanSpec.endsWith("/");

    if (!endsWithSlash) {
      const fileHit = tryResolveFileCandidate(targetParentDir, lastSeg, allDirsExact, resolvedDirs);
      if (fileHit) {
        if (fileHit.status === "ambiguous") {
          return { status: "ambiguous", ...(fileHit.candidates ? { candidates: fileHit.candidates } : {}) };
        }
        // Preserve extensionless style in suggestion if user wrote extensionless import
        const hadExtension = lastSeg.includes(".") && !lastSeg.startsWith(".");
        const actualLast = hadExtension
          ? (fileHit.actualFile ?? lastSeg)
          : (fileHit.actualFile ?? lastSeg).replace(/\.[^.]+$/, "");
        const suggestedPath = [...dirOutputSegments, actualLast].join("/");
        const actualImportSpecifier = suggestedPath.startsWith("..") ? suggestedPath : `./${suggestedPath}`;
        return {
          status: fileHit.status === "exact" ? "resolved" : "case-mismatch",
          ...(fileHit.resolvedRel ? { resolvedRelativePath: fileHit.resolvedRel } : {}),
          actualImportSpecifier,
        };
      }
    }

    // Try directory + index resolution
    const dirSegRes = resolveSegment(targetParentDir, lastSeg);
    if (dirSegRes.status === "missing") return { status: "missing" };
    if (dirSegRes.status === "ambiguous") {
      return { status: "ambiguous", candidates: dirSegRes.candidates };
    }
    const dirExact = allDirsExact && dirSegRes.status === "exact";
    const subDir = [...resolvedDirs, dirSegRes.actual];
    const subDirRel = subDir.join("/");
    const indexHit = tryResolveFileCandidate(subDirRel, "index", dirExact, subDir);
    if (!indexHit) return { status: "missing" };
    if (indexHit.status === "ambiguous") {
      return { status: "ambiguous", ...(indexHit.candidates ? { candidates: indexHit.candidates } : {}) };
    }
    const suggestedPath = [...dirOutputSegments, dirSegRes.actual].join("/");
    const actualImportSpecifier = suggestedPath.startsWith("..") ? suggestedPath : `./${suggestedPath}`;
    return {
      status: indexHit.status === "exact" ? "resolved" : "case-mismatch",
      ...(indexHit.resolvedRel ? { resolvedRelativePath: indexHit.resolvedRel } : {}),
      actualImportSpecifier,
    };
  }

  return {
    resolve(fromFileRelative: string, specifier: string): ImportResolution {
      const fromDir = dirnamePosix(fromFileRelative);
      const cacheKey = `${fromDir}\0${specifier}`;
      let res = resolutionCache.get(cacheKey);
      if (res) return res;
      res = resolveUncached(fromFileRelative, specifier);
      resolutionCache.set(cacheKey, res);
      return res;
    },
  };
}

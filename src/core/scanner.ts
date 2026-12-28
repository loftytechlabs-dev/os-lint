import { join as joinNative } from "node:path";
import type {
  DirectoryEntry,
  FileEntry,
  FileSystemProvider,
  PackageJsonRecord,
  ProjectIndex,
  ResolvedConfig,
  ScanIssue,
  SymlinkRecord,
} from "../types.js";
import { decodeUtf8Strict } from "../utils/filesystem.js";
import { isIgnoredByRules, parseIgnoreFile, parseIgnorePattern, type IgnoreRule } from "../utils/glob.js";
import { basenamePosix, computeLineIndex, extnameLower, joinPosix } from "../utils/paths.js";
import { DEFAULT_IGNORED_DIRS } from "./config.js";

const TRAVERSAL_CONCURRENCY = 24;

interface PendingDir {
  relativePath: string;
  absolutePath: string;
  name: string;
  parentRelativePath: string;
  ignoreStack: readonly IgnoreRule[];
}

export async function scanProject(
  config: ResolvedConfig,
  fs: FileSystemProvider
): Promise<ProjectIndex> {
  const startTime = performance.now();
  const issues: ScanIssue[] = [];
  const files: FileEntry[] = [];
  const directories: DirectoryEntry[] = [];
  const directoryMap = new Map<string, DirectoryEntry>();
  const fileMap = new Map<string, FileEntry>();
  const symlinks: SymlinkRecord[] = [];
  const packageJsonPaths: FileEntry[] = [];
  let filesSkipped = 0;

  // Validate root directory
  let rootStats;
  try {
    rootStats = await fs.lstat(config.cwd);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    issues.push({
      code: code === "EACCES" || code === "EPERM" ? "PERMISSION_ERROR" : "READ_ERROR",
      path: ".",
      message: `Cannot access target directory "${config.cwd}": ${err instanceof Error ? err.message : String(err)}`,
      fatal: true,
    });
    return {
      cwd: config.cwd,
      projectName: basenamePosix(config.cwd) || "project",
      files,
      directories,
      directoryMap,
      fileMap,
      packageJsons: [],
      symlinks,
      issues,
      traversalDurationMs: performance.now() - startTime,
      filesSkipped,
    };
  }

  if (!rootStats.isDirectory()) {
    issues.push({
      code: "READ_ERROR",
      path: ".",
      message: `Target path "${config.cwd}" is not a directory.`,
      fatal: true,
    });
    return {
      cwd: config.cwd,
      projectName: basenamePosix(config.cwd) || "project",
      files,
      directories,
      directoryMap,
      fileMap,
      packageJsons: [],
      symlinks,
      issues,
      traversalDurationMs: performance.now() - startTime,
      filesSkipped,
    };
  }

  // Build initial ignore rules: default excluded dirs + CLI/config ignore patterns
  const baseIgnoreRules: IgnoreRule[] = [];
  for (const dir of DEFAULT_IGNORED_DIRS) {
    const rule = parseIgnorePattern(`${dir}/`, "");
    if (rule) baseIgnoreRules.push(rule);
  }
  for (const pat of config.ignore) {
    const rule = parseIgnorePattern(pat, "");
    if (rule) baseIgnoreRules.push(rule);
  }

  const queue: PendingDir[] = [
    {
      relativePath: "",
      absolutePath: config.cwd,
      name: basenamePosix(config.cwd) || ".",
      parentRelativePath: "",
      ignoreStack: baseIgnoreRules,
    },
  ];

  async function loadDirIgnoreRules(dirAbs: string, dirRel: string): Promise<IgnoreRule[]> {
    const loaded: IgnoreRule[] = [];
    for (const ignoreFileName of [".gitignore", ".oslintignore"]) {
      try {
        const buf = await fs.readFile(joinNative(dirAbs, ignoreFileName));
        const text = decodeUtf8Strict(buf);
        if (text !== null) {
          loaded.push(...parseIgnoreFile(text, dirRel));
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code && code !== "ENOENT") {
          issues.push({
            code: code === "EACCES" || code === "EPERM" ? "PERMISSION_ERROR" : "READ_ERROR",
            path: joinPosix(dirRel, ignoreFileName),
            message: `Failed to read ${ignoreFileName}: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }
    return loaded;
  }

  async function processDirectory(dir: PendingDir): Promise<PendingDir[]> {
    const localIgnoreRules = await loadDirIgnoreRules(dir.absolutePath, dir.relativePath);
    const activeRules =
      localIgnoreRules.length > 0 ? [...dir.ignoreStack, ...localIgnoreRules] : dir.ignoreStack;

    let rawEntries;
    try {
      rawEntries = await fs.readdir(dir.absolutePath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      issues.push({
        code: code === "EACCES" || code === "EPERM" ? "PERMISSION_ERROR" : "READ_ERROR",
        path: dir.relativePath || ".",
        message: `Cannot read directory: ${err instanceof Error ? err.message : String(err)}`,
      });
      return [];
    }

    // Sort deterministically by UTF-16 code unit order
    const sortedEntries = [...rawEntries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const children: string[] = [];
    const childTypes = new Map<string, "file" | "directory" | "symlink" | "other">();
    const subDirs: PendingDir[] = [];

    for (const dirent of sortedEntries) {
      const relPath = joinPosix(dir.relativePath, dirent.name);
      const absPath = joinNative(dir.absolutePath, dirent.name);

      children.push(dirent.name);

      if (dirent.isSymbolicLink()) {
        childTypes.set(dirent.name, "symlink");
        if (!isIgnoredByRules(activeRules, relPath, false)) {
          let isBroken = false;
          try {
            await fs.stat(absPath);
          } catch {
            isBroken = true;
            issues.push({
              code: "BROKEN_SYMLINK",
              path: relPath,
              message: "Symbolic link target does not exist or cannot be accessed.",
            });
          }
          symlinks.push({ relativePath: relPath, isBroken });
        }
        continue;
      }

      if (dirent.isDirectory()) {
        childTypes.set(dirent.name, "directory");
        if (isIgnoredByRules(activeRules, relPath, true)) {
          filesSkipped++;
          continue;
        }
        subDirs.push({
          relativePath: relPath,
          absolutePath: absPath,
          name: dirent.name,
          parentRelativePath: dir.relativePath,
          ignoreStack: activeRules,
        });
        continue;
      }

      if (dirent.isFile()) {
        childTypes.set(dirent.name, "file");
        if (isIgnoredByRules(activeRules, relPath, false)) {
          filesSkipped++;
          continue;
        }
        try {
          const st = await fs.lstat(absPath);
          const fileEntry: FileEntry = {
            relativePath: relPath,
            absolutePath: absPath,
            name: dirent.name,
            parentRelativePath: dir.relativePath,
            extension: extnameLower(dirent.name),
            size: st.size,
            mode: st.mode,
            isSymlink: false,
          };
          files.push(fileEntry);
          fileMap.set(relPath, fileEntry);
          if (dirent.name === "package.json") {
            packageJsonPaths.push(fileEntry);
          }
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | undefined)?.code;
          issues.push({
            code: code === "EACCES" || code === "EPERM" ? "PERMISSION_ERROR" : "READ_ERROR",
            path: relPath,
            message: `Cannot stat file: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
        continue;
      }

      childTypes.set(dirent.name, "other");
    }

    const dirEntry: DirectoryEntry = {
      relativePath: dir.relativePath,
      absolutePath: dir.absolutePath,
      name: dir.name,
      parentRelativePath: dir.parentRelativePath,
      children,
      childTypes,
      isSymlink: false,
    };
    directories.push(dirEntry);
    directoryMap.set(dir.relativePath, dirEntry);

    return subDirs;
  }

  // Bounded-concurrency BFS queue worker pool
  let active = 0;
  let queueIdx = 0;
  await new Promise<void>((resolveAll) => {
    const pump = () => {
      while (active < TRAVERSAL_CONCURRENCY && queueIdx < queue.length) {
        const nextDir = queue[queueIdx++]!;
        active++;
        processDirectory(nextDir)
          .then((subDirs) => {
            if (subDirs.length > 0) {
              queue.push(...subDirs);
            }
          })
          .finally(() => {
            active--;
            if (queueIdx >= queue.length && active === 0) {
              resolveAll();
            } else {
              pump();
            }
          });
      }
      if (queueIdx >= queue.length && active === 0) {
        resolveAll();
      }
    };
    pump();
  });

  // Sort files and directories deterministically after concurrent traversal
  files.sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0));
  directories.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0
  );
  symlinks.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0
  );

  // Parse discovered package.json files
  packageJsonPaths.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0
  );

  const packageJsons: PackageJsonRecord[] = [];
  for (const pkgEntry of packageJsonPaths) {
    if (pkgEntry.size > config.maxFileSizeBytes) {
      issues.push({
        code: "FILE_TOO_LARGE",
        path: pkgEntry.relativePath,
        message: `package.json exceeds maxFileSizeBytes (${pkgEntry.size} bytes).`,
      });
      continue;
    }
    try {
      const buf = await fs.readFile(pkgEntry.absolutePath);
      const raw = decodeUtf8Strict(buf);
      if (raw === null) {
        issues.push({
          code: "INVALID_ENCODING",
          path: pkgEntry.relativePath,
          message: "package.json is not valid UTF-8.",
        });
        continue;
      }
      const lineIndex = computeLineIndex(raw);
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          issues.push({
            code: "MALFORMED_JSON",
            path: pkgEntry.relativePath,
            message: "package.json must contain a top-level JSON object.",
          });
          packageJsons.push({
            relativePath: pkgEntry.relativePath,
            raw,
            parsed: null,
            parseError: "package.json must contain a top-level JSON object.",
            lineIndex,
          });
        } else {
          packageJsons.push({
            relativePath: pkgEntry.relativePath,
            raw,
            parsed: parsed as Record<string, unknown>,
            lineIndex,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        issues.push({
          code: "MALFORMED_JSON",
          path: pkgEntry.relativePath,
          message: `Malformed JSON in package.json: ${msg}`,
        });
        packageJsons.push({
          relativePath: pkgEntry.relativePath,
          raw,
          parsed: null,
          parseError: msg,
          lineIndex,
        });
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      issues.push({
        code: code === "EACCES" || code === "EPERM" ? "PERMISSION_ERROR" : "READ_ERROR",
        path: pkgEntry.relativePath,
        message: `Failed to read package.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  let projectName = basenamePosix(config.cwd) || "project";
  const rootPkg = packageJsons.find((p) => p.relativePath === "package.json");
  if (rootPkg?.parsed && typeof rootPkg.parsed["name"] === "string" && rootPkg.parsed["name"].trim() !== "") {
    projectName = rootPkg.parsed["name"].trim();
  }

  return {
    cwd: config.cwd,
    projectName,
    files,
    directories,
    directoryMap,
    fileMap,
    packageJsons,
    symlinks,
    issues,
    traversalDurationMs: performance.now() - startTime,
    filesSkipped,
  };
}

import { maskCommentsPreserveOffsets } from "../parsers/code-patterns.js";
import type {
  DiagnosticInput,
  FileSystemProvider,
  ImportResolution,
  LineIndex,
  ProjectIndex,
  ResolvedConfig,
  RuleContext,
  ScanIssue,
  Severity,
} from "../types.js";
import { decodeUtf8Strict, isBinaryBuffer, isKnownBinaryExtension } from "../utils/filesystem.js";
import { computeLineIndex } from "../utils/paths.js";
import type { DiagnosticCollector } from "./diagnostics.js";
import { createImportResolver } from "./resolver.js";

const TEXT_CACHE_MAX_ENTRIES = 64;

export function createRuleContextFactory(
  index: ProjectIndex,
  config: ResolvedConfig,
  fs: FileSystemProvider,
  collector: DiagnosticCollector,
  runtimeIssues: ScanIssue[]
) {
  const resolver = createImportResolver(index);
  const textCache = new Map<string, string | null>();
  const lineIndexCache = new Map<string, LineIndex | null>();
  const maskedCache = new Map<string, string | null>();
  const recordedReadIssues = new Set<string>();

  function cacheSet<T>(cache: Map<string, T>, key: string, value: T): void {
    if (cache.size >= TEXT_CACHE_MAX_ENTRIES) {
      const firstKey = cache.keys().next().value;
      if (firstKey !== undefined) {
        cache.delete(firstKey);
      }
    }
    cache.set(key, value);
  }

  async function readTextFile(relativePath: string): Promise<string | null> {
    if (textCache.has(relativePath)) {
      const val = textCache.get(relativePath)!;
      textCache.delete(relativePath);
      textCache.set(relativePath, val);
      return val;
    }

    const entry = index.fileMap.get(relativePath);
    if (!entry) {
      return null;
    }

    if (isKnownBinaryExtension(entry.extension)) {
      cacheSet(textCache, relativePath, null);
      return null;
    }

    if (entry.size > config.maxFileSizeBytes) {
      if (!recordedReadIssues.has(relativePath)) {
        recordedReadIssues.add(relativePath);
        runtimeIssues.push({
          code: "FILE_TOO_LARGE",
          path: relativePath,
          message: `Skipped file (${entry.size} bytes exceeds maxFileSizeBytes=${config.maxFileSizeBytes}).`,
        });
      }
      cacheSet(textCache, relativePath, null);
      return null;
    }

    try {
      const buf = await fs.readFile(entry.absolutePath);
      if (isBinaryBuffer(buf)) {
        cacheSet(textCache, relativePath, null);
        return null;
      }
      const text = decodeUtf8Strict(buf);
      if (text === null) {
        if (!recordedReadIssues.has(relativePath)) {
          recordedReadIssues.add(relativePath);
          runtimeIssues.push({
            code: "INVALID_ENCODING",
            path: relativePath,
            message: "Skipped file because it is not valid UTF-8.",
          });
        }
        cacheSet(textCache, relativePath, null);
        return null;
      }
      cacheSet(textCache, relativePath, text);
      return text;
    } catch (err) {
      if (!recordedReadIssues.has(relativePath)) {
        recordedReadIssues.add(relativePath);
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        const isPerm = code === "EACCES" || code === "EPERM";
        runtimeIssues.push({
          code: isPerm ? "PERMISSION_ERROR" : "READ_ERROR",
          path: relativePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      cacheSet(textCache, relativePath, null);
      return null;
    }
  }

  async function getLineIndex(relativePath: string): Promise<LineIndex | null> {
    if (lineIndexCache.has(relativePath)) {
      return lineIndexCache.get(relativePath)!;
    }
    const text = await readTextFile(relativePath);
    if (text === null) {
      cacheSet(lineIndexCache, relativePath, null);
      return null;
    }
    const li = computeLineIndex(text);
    cacheSet(lineIndexCache, relativePath, li);
    return li;
  }

  async function getMaskedSource(relativePath: string): Promise<string | null> {
    if (maskedCache.has(relativePath)) {
      return maskedCache.get(relativePath)!;
    }
    const text = await readTextFile(relativePath);
    if (text === null) {
      cacheSet(maskedCache, relativePath, null);
      return null;
    }
    const masked = maskCommentsPreserveOffsets(text);
    cacheSet(maskedCache, relativePath, masked);
    return masked;
  }

  return {
    forRule(ruleId: string, defaultSeverity: Severity, configuredSeverity: Severity): RuleContext {
      return {
        index,
        config,
        fs,
        readTextFile,
        getLineIndex,
        getMaskedSource,
        resolveImport(fromFileRelative: string, specifier: string): ImportResolution {
          return resolver.resolve(fromFileRelative, specifier);
        },
        report(diagnostic: DiagnosticInput): void {
          collector.add(ruleId, configuredSeverity, {
            ...diagnostic,
            severity: diagnostic.severity ?? configuredSeverity ?? defaultSeverity,
          });
        },
        addIssue(issue: ScanIssue): void {
          runtimeIssues.push(issue);
        },
      };
    },
  };
}

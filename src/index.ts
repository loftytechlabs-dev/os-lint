import { runScan } from "./core/engine.js";
import type { ScanOptions, ScanResult } from "./types.js";

export async function scan(options: ScanOptions = {}): Promise<ScanResult> {
  return runScan(options);
}

export { PACKAGE_VERSION, runScan } from "./core/engine.js";
export {
  ConfigValidationError,
  DEFAULT_IGNORED_DIRS,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  DEFAULT_MAX_PATH_LENGTH,
  DEFAULT_PLATFORMS,
  DEFAULT_WINDOWS_ROOT,
  loadAndResolveConfig,
  validateConfigObject,
} from "./core/config.js";
export { DiagnosticCollector, compareDiagnostics } from "./core/diagnostics.js";
export { createImportResolver, SCRIPT_EXTENSIONS } from "./core/resolver.js";
export { scanProject } from "./core/scanner.js";
export { BUILTIN_RULES, MANDATORY_RULES, createRuleRegistry } from "./rules/index.js";
export { formatJsonError, formatJsonReport } from "./reporters/json.js";
export {
  formatRuleExplainTerminal,
  formatRuleListTerminal,
  formatTerminalReport,
} from "./reporters/terminal.js";
export { NodeFileSystem } from "./utils/filesystem.js";

export type {
  Diagnostic,
  DiagnosticInput,
  DirectoryEntry,
  FileEntry,
  FileSystemProvider,
  FixSafety,
  FixSuggestion,
  FsDirEntry,
  FsStats,
  ImportResolution,
  LineIndex,
  OsLintConfig,
  PackageJsonRecord,
  ProjectIndex,
  ResolvedConfig,
  Rule,
  RuleCategory,
  RuleContext,
  RuleLevel,
  RuleMeta,
  ScanIssue,
  ScanIssueCode,
  ScanOptions,
  ScanResult,
  ScanStatus,
  ScanSummary,
  Severity,
  SourceLocation,
  SymlinkRecord,
  TargetPlatform,
} from "./types.js";

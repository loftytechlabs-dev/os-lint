export type TargetPlatform = "windows" | "linux" | "macos";

export type Severity = "error" | "warning";

export type RuleLevel = "error" | "warning" | "off";

export type RuleCategory =
  | "scripts"
  | "filesystem"
  | "imports"
  | "code"
  | "repository";

export type FixSafety = "safe" | "review-required";

export interface SourceLocation {
  line: number;
  column: number;
}

export interface FixSuggestion {
  description: string;
  replacement?: string;
  safety: FixSafety;
  location?: SourceLocation | null;
}

export interface Diagnostic {
  ruleId: string;
  severity: Severity;
  platforms: readonly TargetPlatform[];
  file: string;
  location: SourceLocation | null;
  expression?: string;
  message: string;
  remediation: string;
  suggestion?: string;
  fix?: FixSuggestion;
}

export type DiagnosticInput = Omit<Diagnostic, "ruleId" | "severity"> & {
  severity?: Severity;
};

export interface FsDirEntry {
  name: string;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface FsStats {
  size: number;
  mode: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export interface FileSystemProvider {
  readdir(dirPath: string): Promise<readonly FsDirEntry[]>;
  stat(targetPath: string): Promise<FsStats>;
  lstat(targetPath: string): Promise<FsStats>;
  readFile(filePath: string): Promise<Buffer>;
  realpath?(targetPath: string): Promise<string>;
}

export interface FileEntry {
  relativePath: string;
  absolutePath: string;
  name: string;
  parentRelativePath: string;
  extension: string;
  size: number;
  mode: number;
  isSymlink: boolean;
}

export interface DirectoryEntry {
  relativePath: string;
  absolutePath: string;
  name: string;
  parentRelativePath: string;
  children: readonly string[];
  childTypes: ReadonlyMap<string, "file" | "directory" | "symlink" | "other">;
  isSymlink: boolean;
}

export type ScanIssueCode =
  | "PERMISSION_ERROR"
  | "READ_ERROR"
  | "MALFORMED_JSON"
  | "BROKEN_SYMLINK"
  | "FILE_TOO_LARGE"
  | "INVALID_ENCODING"
  | "CONFIG_ERROR";

export interface ScanIssue {
  code: ScanIssueCode;
  path: string;
  message: string;
  fatal?: boolean;
}

export interface LineIndex {
  lineStarts: readonly number[];
  length: number;
}

export interface PackageJsonRecord {
  relativePath: string;
  raw: string;
  parsed: Record<string, unknown> | null;
  parseError?: string;
  lineIndex: LineIndex;
}

export interface SymlinkRecord {
  relativePath: string;
  isBroken: boolean;
}

export interface ProjectIndex {
  cwd: string;
  projectName: string;
  files: readonly FileEntry[];
  directories: readonly DirectoryEntry[];
  directoryMap: ReadonlyMap<string, DirectoryEntry>;
  fileMap: ReadonlyMap<string, FileEntry>;
  packageJsons: readonly PackageJsonRecord[];
  symlinks: readonly SymlinkRecord[];
  issues: readonly ScanIssue[];
  traversalDurationMs: number;
  filesSkipped: number;
}

export interface ImportResolution {
  status: "resolved" | "case-mismatch" | "missing" | "external" | "ambiguous";
  resolvedRelativePath?: string;
  actualImportSpecifier?: string;
  candidates?: readonly string[];
}

export interface RuleMeta {
  id: string;
  title: string;
  category: RuleCategory;
  defaultSeverity: Severity;
  platforms: readonly TargetPlatform[];
  description: string;
  rationale: string;
  remediation: string;
  fixSafety: FixSafety;
  mandatory: boolean;
}

export interface RuleContext {
  index: ProjectIndex;
  config: ResolvedConfig;
  fs: FileSystemProvider;
  readTextFile(relativePath: string): Promise<string | null>;
  getLineIndex(relativePath: string): Promise<LineIndex | null>;
  getMaskedSource(relativePath: string): Promise<string | null>;
  resolveImport(fromFileRelative: string, specifier: string): ImportResolution;
  report(diagnostic: DiagnosticInput): void;
  addIssue(issue: ScanIssue): void;
}

export interface Rule {
  meta: RuleMeta;
  run?(context: RuleContext): Promise<void> | void;
  runOnFile?(file: FileEntry, context: RuleContext): Promise<void> | void;
}

export interface OsLintConfig {
  platforms?: readonly TargetPlatform[];
  strict?: boolean;
  maxPathLength?: number;
  windowsRoot?: string;
  ignore?: readonly string[];
  rules?: Readonly<Record<string, RuleLevel>>;
  maxFileSizeBytes?: number;
  customRules?: readonly Rule[];
}

export interface ScanOptions extends OsLintConfig {
  cwd?: string;
  fs?: FileSystemProvider;
  includeRuleTimings?: boolean;
}

export interface ResolvedConfig {
  cwd: string;
  platforms: readonly TargetPlatform[];
  strict: boolean;
  maxPathLength: number;
  windowsRoot: string;
  ignore: readonly string[];
  rules: ReadonlyMap<string, RuleLevel>;
  maxFileSizeBytes: number;
  configFilePath: string | null;
}

export type ScanStatus = "passed" | "failed" | "incomplete";

export interface ScanSummary {
  projectName: string;
  targets: readonly TargetPlatform[];
  filesScanned: number;
  directoriesScanned: number;
  rulesEnabled: number;
  errors: number;
  warnings: number;
  durationMs: number;
  traversalDurationMs: number;
  ruleExecutionDurationMs: number;
}

export interface ScanResult {
  version: string;
  schemaVersion: 1;
  status: ScanStatus;
  summary: ScanSummary;
  diagnostics: readonly Diagnostic[];
  issues: readonly ScanIssue[];
  ruleTimings?: Readonly<Record<string, number>>;
}

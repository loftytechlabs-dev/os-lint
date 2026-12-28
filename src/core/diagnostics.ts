import type { Diagnostic, DiagnosticInput, Severity, TargetPlatform } from "../types.js";

export class DiagnosticCollector {
  private readonly diagnostics: Diagnostic[] = [];
  private readonly seen = new Set<string>();
  private readonly activePlatforms: ReadonlySet<TargetPlatform>;

  constructor(platforms: readonly TargetPlatform[]) {
    this.activePlatforms = new Set(platforms);
  }

  add(ruleId: string, defaultSeverity: Severity, input: DiagnosticInput): void {
    const matchingPlatforms = input.platforms.filter((p) => this.activePlatforms.has(p));
    if (matchingPlatforms.length === 0) {
      return;
    }

    const severity = input.severity ?? defaultSeverity;
    const line = input.location?.line ?? 0;
    const column = input.location?.column ?? 0;
    const key = `${ruleId}|${input.file}|${line}|${column}|${input.expression ?? ""}|${input.message}`;
    if (this.seen.has(key)) {
      return;
    }
    this.seen.add(key);

    const diagnostic: Diagnostic = {
      ruleId,
      severity,
      platforms: matchingPlatforms,
      file: input.file,
      location: input.location,
      message: input.message,
      remediation: input.remediation,
      ...(input.expression !== undefined ? { expression: input.expression } : {}),
      ...(input.suggestion !== undefined ? { suggestion: input.suggestion } : {}),
      ...(input.fix !== undefined ? { fix: input.fix } : {}),
    };

    this.diagnostics.push(diagnostic);
  }

  getAll(): readonly Diagnostic[] {
    return [...this.diagnostics].sort(compareDiagnostics);
  }
}

export function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  if (a.severity !== b.severity) {
    return a.severity === "error" ? -1 : 1;
  }
  if (a.file !== b.file) {
    return a.file < b.file ? -1 : 1;
  }
  const aLine = a.location?.line ?? 0;
  const bLine = b.location?.line ?? 0;
  if (aLine !== bLine) {
    return aLine - bLine;
  }
  const aCol = a.location?.column ?? 0;
  const bCol = b.location?.column ?? 0;
  if (aCol !== bCol) {
    return aCol - bCol;
  }
  if (a.ruleId !== b.ruleId) {
    return a.ruleId < b.ruleId ? -1 : 1;
  }
  if (a.message !== b.message) {
    return a.message < b.message ? -1 : 1;
  }
  return 0;
}

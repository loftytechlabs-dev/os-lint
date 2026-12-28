import { createRuleRegistry } from "../rules/index.js";
import type {
  Rule,
  ScanIssue,
  ScanOptions,
  ScanResult,
  ScanStatus,
  Severity,
} from "../types.js";
import { NodeFileSystem } from "../utils/filesystem.js";
import { loadAndResolveConfig } from "./config.js";
import { createRuleContextFactory } from "./context.js";
import { DiagnosticCollector } from "./diagnostics.js";
import { scanProject } from "./scanner.js";

export const PACKAGE_VERSION = "1.0.0";

const INCOMPLETE_ISSUE_CODES = new Set([
  "PERMISSION_ERROR",
  "READ_ERROR",
  "MALFORMED_JSON",
  "FILE_TOO_LARGE",
  "INVALID_ENCODING",
  "CONFIG_ERROR",
]);

export async function runScan(options: ScanOptions = {}): Promise<ScanResult> {
  const totalStart = performance.now();
  const fs = options.fs ?? new NodeFileSystem();
  const registry = createRuleRegistry(options.customRules);

  const config = await loadAndResolveConfig(
    options,
    fs,
    registry.knownRuleIds,
    registry.defaultLevels
  );

  const index = await scanProject(config, fs);
  const runtimeIssues: ScanIssue[] = [...index.issues];

  const hasFatal = runtimeIssues.some((issue) => issue.fatal);
  if (hasFatal) {
    const durationMs = Math.round(performance.now() - totalStart);
    return {
      version: PACKAGE_VERSION,
      schemaVersion: 1,
      status: "incomplete",
      summary: {
        projectName: index.projectName,
        targets: config.platforms,
        filesScanned: index.files.length,
        directoriesScanned: index.directories.length,
        rulesEnabled: 0,
        errors: 0,
        warnings: 0,
        durationMs,
        traversalDurationMs: Math.round(index.traversalDurationMs),
        ruleExecutionDurationMs: 0,
      },
      diagnostics: [],
      issues: runtimeIssues,
    };
  }

  const activePlatformSet = new Set(config.platforms);
  const enabledRules: Array<{ rule: Rule; severity: Severity }> = [];
  for (const rule of registry.rules) {
    const level = config.rules.get(rule.meta.id) ?? rule.meta.defaultSeverity;
    if (level === "off") continue;
    const appliesToTarget = rule.meta.platforms.some((p) => activePlatformSet.has(p));
    if (!appliesToTarget) continue;
    enabledRules.push({ rule, severity: level });
  }

  const collector = new DiagnosticCollector(config.platforms);
  const contextFactory = createRuleContextFactory(
    index,
    config,
    fs,
    collector,
    runtimeIssues
  );

  const ruleStart = performance.now();
  const ruleTimings: Record<string, number> = {};

  const projectWideRules: Array<{ rule: Rule; severity: Severity }> = [];
  const perFileRules: Array<{ rule: Rule; severity: Severity; ctx: ReturnType<typeof contextFactory.forRule> }> = [];

  for (const { rule, severity } of enabledRules) {
    ruleTimings[rule.meta.id] = 0;
    if (rule.runOnFile) {
      perFileRules.push({
        rule,
        severity,
        ctx: contextFactory.forRule(rule.meta.id, rule.meta.defaultSeverity, severity),
      });
    } else if (rule.run) {
      projectWideRules.push({ rule, severity });
    }
  }

  for (const { rule, severity } of projectWideRules) {
    const rStart = performance.now();
    const ctx = contextFactory.forRule(rule.meta.id, rule.meta.defaultSeverity, severity);
    await rule.run!(ctx);
    ruleTimings[rule.meta.id] = Math.round((performance.now() - rStart) * 100) / 100;
  }

  // Execute per-file rules in a single pass over index.files with bounded concurrency
  // so each file is read, decoded, and comment-masked only once.
  if (perFileRules.length > 0) {
    const FILE_CONCURRENCY = 16;
    let fileIdx = 0;
    const files = index.files;

    const worker = async () => {
      while (fileIdx < files.length) {
        const file = files[fileIdx++]!;
        for (const entry of perFileRules) {
          const rStart = performance.now();
          await entry.rule.runOnFile!(file, entry.ctx);
          ruleTimings[entry.rule.meta.id] =
            (ruleTimings[entry.rule.meta.id] ?? 0) + (performance.now() - rStart);
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(FILE_CONCURRENCY, files.length) },
      () => worker()
    );
    await Promise.all(workers);

    for (const entry of perFileRules) {
      ruleTimings[entry.rule.meta.id] =
        Math.round((ruleTimings[entry.rule.meta.id] ?? 0) * 100) / 100;
    }
  }

  const ruleExecutionDurationMs = Math.round(performance.now() - ruleStart);
  const diagnostics = collector.getAll();

  let errors = 0;
  let warnings = 0;
  for (const d of diagnostics) {
    if (d.severity === "error") errors++;
    else warnings++;
  }

  const hasIncompleteIssues = runtimeIssues.some(
    (issue) => issue.fatal || INCOMPLETE_ISSUE_CODES.has(issue.code)
  );

  let status: ScanStatus = "passed";
  if (errors > 0 || (config.strict && warnings > 0)) {
    status = "failed";
  } else if (hasIncompleteIssues) {
    status = "incomplete";
  }

  const durationMs = Math.round(performance.now() - totalStart);

  return {
    version: PACKAGE_VERSION,
    schemaVersion: 1,
    status,
    summary: {
      projectName: index.projectName,
      targets: config.platforms,
      filesScanned: index.files.length,
      directoriesScanned: index.directories.length,
      rulesEnabled: enabledRules.length,
      errors,
      warnings,
      durationMs,
      traversalDurationMs: Math.round(index.traversalDurationMs),
      ruleExecutionDurationMs,
    },
    diagnostics,
    issues: runtimeIssues,
    ...(options.includeRuleTimings ? { ruleTimings } : {}),
  };
}

import { PACKAGE_VERSION } from "../core/engine.js";
import type { Diagnostic, RuleMeta, ScanResult, TargetPlatform } from "../types.js";
import { createPalette, type ColorPalette } from "../utils/colors.js";
import { sanitizeTerminalText } from "../utils/paths.js";

export interface TerminalFormatOptions {
  verbose?: boolean;
  quiet?: boolean;
  fixPreview?: boolean;
  strict?: boolean;
  columns?: number;
  palette?: ColorPalette;
}

const PLATFORM_LABELS: Readonly<Record<TargetPlatform, string>> = {
  windows: "Windows",
  linux: "Linux",
  macos: "macOS",
};

function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

function formatLocation(diag: Diagnostic): string {
  const file = sanitizeTerminalText(diag.file);
  if (!diag.location) return file;
  return `${file}:${diag.location.line}:${diag.location.column}`;
}

function wrapText(text: string, width: number, indent: string): string[] {
  const maxContent = Math.max(24, width - indent.length);
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= maxContent) {
      current += " " + word;
    } else {
      lines.push(indent + current);
      current = word;
    }
  }
  if (current.length > 0) {
    lines.push(indent + current);
  }
  return lines;
}

export function formatTerminalReport(
  result: ScanResult,
  options: TerminalFormatOptions = {}
): string {
  const palette = options.palette ?? createPalette();
  const width = Math.max(40, Math.min(options.columns ?? (process.stdout.columns || 80), 100));
  const dividerChar = palette.unicode ? "─" : "-";
  const divider = dividerChar.repeat(Math.min(44, width));
  const lines: string[] = [];

  if (!options.quiet) {
    lines.push(`${palette.bold(`os-lint v${PACKAGE_VERSION}`)}`);
    lines.push("");
    lines.push(palette.dim("Cross-platform compatibility scan"));
    lines.push("");
    lines.push(
      `Project      ${sanitizeTerminalText(result.summary.projectName)}`
    );
    lines.push(
      `Targets      ${result.summary.targets.map((t) => PLATFORM_LABELS[t]).join(", ")}`
    );
    lines.push(`Files        ${formatCount(result.summary.filesScanned)}`);
    lines.push(`Rules        ${result.summary.rulesEnabled} enabled`);
    lines.push("");
  }

  for (const diag of result.diagnostics) {
    if (options.quiet && diag.severity !== "error" && !options.strict) {
      continue;
    }
    const badge =
      diag.severity === "error"
        ? palette.red(palette.bold("ERROR"))
        : palette.yellow(palette.bold("WARNING"));

    lines.push(`${badge}  ${palette.bold(diag.ruleId)}`);
    lines.push(`  ${palette.cyan(formatLocation(diag))}`);
    if (diag.expression) {
      lines.push("");
      lines.push(`  ${sanitizeTerminalText(diag.expression)}`);
    }
    lines.push("");
    for (const wrapped of wrapText(sanitizeTerminalText(diag.message), width, "  ")) {
      lines.push(wrapped);
    }

    if (options.fixPreview && diag.fix) {
      lines.push("");
      const safetyTag =
        diag.fix.safety === "safe"
          ? palette.green("[safe fix preview]")
          : palette.yellow("[review required]");
      lines.push(`  ${safetyTag} ${sanitizeTerminalText(diag.fix.description)}`);
      if (diag.fix.replacement) {
        lines.push(`  ${palette.green("+ " + sanitizeTerminalText(diag.fix.replacement))}`);
      }
    } else if (diag.suggestion) {
      lines.push("");
      lines.push(`  ${palette.dim("Fix:")} ${sanitizeTerminalText(diag.suggestion)}`);
    }

    if (options.verbose) {
      lines.push(`  ${palette.dim("Targets:")} ${diag.platforms.map((p) => PLATFORM_LABELS[p]).join(", ")}`);
      lines.push(`  ${palette.dim("Guidance:")} ${sanitizeTerminalText(diag.remediation)}`);
    }

    lines.push("");
  }

  if (result.issues.length > 0 && (!options.quiet || result.status === "incomplete")) {
    lines.push(palette.yellow(palette.bold("Scan Notices")));
    for (const issue of result.issues) {
      lines.push(
        `  [${issue.code}] ${sanitizeTerminalText(issue.path)}: ${sanitizeTerminalText(issue.message)}`
      );
    }
    lines.push("");
  }

  if (options.verbose && result.ruleTimings) {
    lines.push(palette.dim("Rule Execution Timings"));
    for (const [id, ms] of Object.entries(result.ruleTimings)) {
      lines.push(`  ${id.padEnd(32)} ${ms.toFixed(2)}ms`);
    }
    lines.push("");
  }

  if (!options.quiet || result.diagnostics.length > 0 || result.status !== "passed") {
    lines.push(palette.dim(divider));
    lines.push("");
    lines.push(`  Errors       ${result.summary.errors}`);
    lines.push(`  Warnings     ${result.summary.warnings}`);
    lines.push(`  Files        ${formatCount(result.summary.filesScanned)}`);
    lines.push(`  Duration     ${result.summary.durationMs}ms`);
    lines.push("");

    if (result.status === "incomplete") {
      lines.push(
        palette.yellow(
          palette.bold("Compatibility scan incomplete due to unreadable or malformed inputs.")
        )
      );
    } else if (result.status === "failed") {
      lines.push(palette.red(palette.bold("Compatibility check failed.")));
    } else if (result.summary.warnings > 0) {
      lines.push(
        palette.yellow("Compatibility check passed with warnings (use --strict to fail on warnings).")
      );
    } else {
      lines.push(palette.green(palette.bold("Compatibility check passed.")));
    }
  }

  return lines.join("\n");
}

export function formatRuleListTerminal(
  rules: readonly RuleMeta[],
  palette: ColorPalette = createPalette()
): string {
  const lines: string[] = [];
  lines.push(palette.bold(`os-lint v${PACKAGE_VERSION} — Available Rules (${rules.length})`));
  lines.push("");

  for (const rule of rules) {
    const sev =
      rule.defaultSeverity === "error"
        ? palette.red("error  ")
        : palette.yellow("warning");
    const platforms = rule.platforms.map((p) => PLATFORM_LABELS[p]).join(", ");
    const tag = rule.mandatory ? palette.cyan("core") : palette.dim("adv ");
    lines.push(`  ${palette.bold(rule.id.padEnd(32))} ${sev}  ${tag}  [${platforms}]`);
    lines.push(`    ${palette.dim(rule.title)}`);
  }

  lines.push("");
  lines.push(palette.dim("Run `os-lint --explain <rule-id>` for detailed documentation."));
  return lines.join("\n");
}

export function formatRuleExplainTerminal(
  rule: RuleMeta,
  palette: ColorPalette = createPalette()
): string {
  const lines: string[] = [];
  lines.push(palette.bold(`${rule.id} — ${rule.title}`));
  lines.push("");
  lines.push(`  Category         ${rule.category}`);
  lines.push(`  Default Severity ${rule.defaultSeverity}`);
  lines.push(`  Platforms        ${rule.platforms.map((p) => PLATFORM_LABELS[p]).join(", ")}`);
  lines.push(`  Fix Safety       ${rule.fixSafety}`);
  lines.push(`  Tier             ${rule.mandatory ? "Core (mandatory)" : "Advanced"}`);
  lines.push("");
  lines.push(palette.bold("Description"));
  lines.push(`  ${rule.description}`);
  lines.push("");
  lines.push(palette.bold("Why It Matters"));
  lines.push(`  ${rule.rationale}`);
  lines.push("");
  lines.push(palette.bold("How To Fix"));
  lines.push(`  ${rule.remediation}`);
  return lines.join("\n");
}

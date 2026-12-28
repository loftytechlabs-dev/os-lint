#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ConfigValidationError } from "./core/config.js";
import { PACKAGE_VERSION, runScan } from "./core/engine.js";
import {
  formatJsonError,
  formatJsonReport,
  formatJsonRuleExplain,
  formatJsonRuleList,
} from "./reporters/json.js";
import {
  formatRuleExplainTerminal,
  formatRuleListTerminal,
  formatTerminalReport,
} from "./reporters/terminal.js";
import { createRuleRegistry } from "./rules/index.js";
import type { RuleLevel, ScanOptions, TargetPlatform } from "./types.js";
import { createPalette } from "./utils/colors.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

const DEFAULT_IO: CliIo = {
  stdout: (text) => process.stdout.write(text + "\n"),
  stderr: (text) => process.stderr.write(text + "\n"),
};

const VALID_PLATFORMS = new Set<string>(["windows", "linux", "macos"]);
const VALID_RULE_LEVELS = new Set<string>(["error", "warning", "off"]);

function getHelpText(): string {
  return [
    `os-lint v${PACKAGE_VERSION} — Write anywhere. Run everywhere.`,
    "",
    "Usage:",
    "  os-lint [path] [options]",
    "",
    "Options:",
    "  --cwd <dir>               Directory to scan (default: current directory)",
    "  --platform <target>       Target OS: windows, linux, macos (repeatable)",
    "  --ignore <glob>           Ignore pattern (repeatable)",
    "  --strict                  Treat warnings as errors (exit code 1)",
    "  --json                    Emit machine-readable JSON to stdout",
    "  --max-path <length>       Windows path length warning threshold (default: 240)",
    "  --windows-root <path>     Estimated Windows checkout root (default: C:\\Projects\\App)",
    "  --rule <id=level>         Override rule level: error, warning, off (repeatable)",
    "  --fix-preview             Preview suggested fixes without modifying files",
    "  --list-rules              List all available compatibility rules",
    "  --explain <rule-id>       Show detailed documentation for a rule",
    "  --verbose                 Show extra guidance, notices, and rule timings",
    "  --quiet                   Suppress non-essential output",
    "  -v, --version             Print version number",
    "  -h, --help                Show this help message",
    "",
    "Exit Codes:",
    "  0  No errors detected",
    "  1  Compatibility errors detected (or warnings in --strict mode)",
    "  2  Invalid usage, invalid configuration, or scan execution failure",
  ].join("\n");
}

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

interface ParsedCliArgs {
  mode: "scan" | "help" | "version" | "list-rules" | "explain";
  explainRuleId?: string;
  cwd?: string;
  strict?: boolean;
  json: boolean;
  verbose: boolean;
  quiet: boolean;
  fixPreview: boolean;
  platforms?: TargetPlatform[];
  ignore: string[];
  maxPathLength?: number;
  windowsRoot?: string;
  rules?: Record<string, RuleLevel>;
}

function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const parsed: ParsedCliArgs = {
    mode: "scan",
    json: false,
    verbose: false,
    quiet: false,
    fixPreview: false,
    ignore: [],
  };

  let positionalPath: string | undefined;
  let explicitCwd: string | undefined;
  const platforms: TargetPlatform[] = [];
  const rules: Record<string, RuleLevel> = {};
  let hasRules = false;

  const takeValue = (flag: string, idx: number): { val: string; nextIdx: number } => {
    const raw = argv[idx]!;
    const eqIdx = raw.indexOf("=");
    if (eqIdx !== -1) {
      const val = raw.slice(eqIdx + 1);
      if (val === "") {
        throw new CliUsageError(`Option ${flag} requires a non-empty value.`);
      }
      return { val, nextIdx: idx };
    }
    if (idx + 1 >= argv.length) {
      throw new CliUsageError(`Option ${flag} requires a value.`);
    }
    return { val: argv[idx + 1]!, nextIdx: idx + 1 };
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;

    switch (flagName) {
      case "-h":
      case "--help":
        parsed.mode = "help";
        break;
      case "-v":
      case "--version":
        parsed.mode = "version";
        break;
      case "--list-rules":
        parsed.mode = "list-rules";
        break;
      case "--explain": {
        const { val, nextIdx } = takeValue("--explain", i);
        i = nextIdx;
        parsed.mode = "explain";
        parsed.explainRuleId = val;
        break;
      }
      case "--strict":
        parsed.strict = true;
        break;
      case "--json":
        parsed.json = true;
        break;
      case "--verbose":
        parsed.verbose = true;
        break;
      case "--quiet":
        parsed.quiet = true;
        break;
      case "--fix-preview":
        parsed.fixPreview = true;
        break;
      case "--cwd": {
        const { val, nextIdx } = takeValue("--cwd", i);
        i = nextIdx;
        explicitCwd = val;
        break;
      }
      case "--ignore": {
        const { val, nextIdx } = takeValue("--ignore", i);
        i = nextIdx;
        parsed.ignore.push(val);
        break;
      }
      case "--platform": {
        const { val, nextIdx } = takeValue("--platform", i);
        i = nextIdx;
        for (const item of val.split(",")) {
          const trimmed = item.trim().toLowerCase();
          if (!VALID_PLATFORMS.has(trimmed)) {
            throw new CliUsageError(
              `Invalid platform "${item}". Expected one of: windows, linux, macos.`
            );
          }
          if (!platforms.includes(trimmed as TargetPlatform)) {
            platforms.push(trimmed as TargetPlatform);
          }
        }
        break;
      }
      case "--max-path": {
        const { val, nextIdx } = takeValue("--max-path", i);
        i = nextIdx;
        if (!/^\d+$/.test(val)) {
          throw new CliUsageError(`Invalid --max-path "${val}". Expected a positive integer.`);
        }
        const num = Number.parseInt(val, 10);
        if (!Number.isSafeInteger(num) || num < 1) {
          throw new CliUsageError(`Invalid --max-path "${val}". Expected a positive integer.`);
        }
        parsed.maxPathLength = num;
        break;
      }
      case "--windows-root": {
        const { val, nextIdx } = takeValue("--windows-root", i);
        i = nextIdx;
        if (val.trim() === "") {
          throw new CliUsageError("--windows-root must be a non-empty string.");
        }
        parsed.windowsRoot = val;
        break;
      }
      case "--rule": {
        const { val, nextIdx } = takeValue("--rule", i);
        i = nextIdx;
        const eq = val.indexOf("=");
        if (eq <= 0) {
          throw new CliUsageError(
            `Invalid --rule "${val}". Expected format: <rule-id>=<error|warning|off>.`
          );
        }
        const ruleId = val.slice(0, eq);
        const level = val.slice(eq + 1);
        if (!VALID_RULE_LEVELS.has(level)) {
          throw new CliUsageError(
            `Invalid rule level "${level}" for "${ruleId}". Expected error, warning, or off.`
          );
        }
        rules[ruleId] = level as RuleLevel;
        hasRules = true;
        break;
      }
      default: {
        if (arg.startsWith("-")) {
          throw new CliUsageError(`Unknown option "${arg}". Run "os-lint --help" for usage.`);
        }
        if (positionalPath !== undefined) {
          throw new CliUsageError(
            `Unexpected extra argument "${arg}". Only one target path may be specified.`
          );
        }
        positionalPath = arg;
        break;
      }
    }
  }

  if (positionalPath !== undefined && explicitCwd !== undefined) {
    throw new CliUsageError("Cannot specify both a positional path and --cwd.");
  }

  const targetCwd = explicitCwd ?? positionalPath;
  if (targetCwd !== undefined) {
    parsed.cwd = targetCwd;
  }
  if (platforms.length > 0) {
    parsed.platforms = platforms;
  }
  if (hasRules) {
    parsed.rules = rules;
  }

  return parsed;
}

export async function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): Promise<number> {
  let parsed: ParsedCliArgs;
  const wantsJsonEarly = argv.includes("--json");

  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (wantsJsonEarly) {
      io.stdout(formatJsonError("INVALID_USAGE", msg));
    } else {
      io.stderr(`Error: ${msg}`);
    }
    return 2;
  }

  if (parsed.mode === "help") {
    io.stdout(getHelpText());
    return 0;
  }

  if (parsed.mode === "version") {
    io.stdout(PACKAGE_VERSION);
    return 0;
  }

  const registry = createRuleRegistry();
  const palette = createPalette();

  if (parsed.mode === "list-rules") {
    const metaList = registry.getMetaList();
    if (parsed.json) {
      io.stdout(formatJsonRuleList(metaList));
    } else {
      io.stdout(formatRuleListTerminal(metaList, palette));
    }
    return 0;
  }

  if (parsed.mode === "explain") {
    const rule = parsed.explainRuleId ? registry.ruleMap.get(parsed.explainRuleId) : undefined;
    if (!rule) {
      const msg = `Unknown rule "${parsed.explainRuleId ?? ""}". Run "os-lint --list-rules" to see available rules.`;
      if (parsed.json) {
        io.stdout(formatJsonError("UNKNOWN_RULE", msg));
      } else {
        io.stderr(`Error: ${msg}`);
      }
      return 2;
    }
    if (parsed.json) {
      io.stdout(formatJsonRuleExplain(rule.meta));
    } else {
      io.stdout(formatRuleExplainTerminal(rule.meta, palette));
    }
    return 0;
  }

  const scanOptions: ScanOptions = {
    ...(parsed.cwd !== undefined ? { cwd: parsed.cwd } : {}),
    ...(parsed.platforms !== undefined ? { platforms: parsed.platforms } : {}),
    ...(parsed.strict !== undefined ? { strict: parsed.strict } : {}),
    ...(parsed.maxPathLength !== undefined ? { maxPathLength: parsed.maxPathLength } : {}),
    ...(parsed.windowsRoot !== undefined ? { windowsRoot: parsed.windowsRoot } : {}),
    ...(parsed.ignore.length > 0 ? { ignore: parsed.ignore } : {}),
    ...(parsed.rules !== undefined ? { rules: parsed.rules } : {}),
    includeRuleTimings: parsed.verbose,
  };

  try {
    const result = await runScan(scanOptions);

    if (parsed.json) {
      io.stdout(formatJsonReport(result));
    } else {
      io.stdout(
        formatTerminalReport(result, {
          verbose: parsed.verbose,
          quiet: parsed.quiet,
          fixPreview: parsed.fixPreview,
          strict: Boolean(parsed.strict),
          palette,
        })
      );
    }

    if (result.status === "incomplete") {
      return 2;
    }
    if (result.status === "failed") {
      return 1;
    }
    return 0;
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      if (parsed.json) {
        io.stdout(formatJsonError("INVALID_CONFIG", err.message));
      } else {
        io.stderr(`Configuration Error: ${err.message}`);
      }
      return 2;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (parsed.json) {
      io.stdout(formatJsonError("SCAN_FAILURE", msg));
    } else {
      io.stderr(`Scan Error: ${msg}`);
    }
    return 2;
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const resolvedEntry = realpathSync(resolve(entry));
    return import.meta.url === pathToFileURL(resolvedEntry).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  }
}

if (isMainModule()) {
  runCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exit(exitCode);
    },
    (err) => {
      process.stderr.write(`Fatal Error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(2);
    }
  );
}

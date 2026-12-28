import { resolve as resolvePath } from "node:path";
import type {
  FileSystemProvider,
  OsLintConfig,
  ResolvedConfig,
  RuleLevel,
  ScanOptions,
  TargetPlatform,
} from "../types.js";
import { decodeUtf8Strict } from "../utils/filesystem.js";

export const DEFAULT_PLATFORMS: readonly TargetPlatform[] = ["windows", "linux", "macos"];
export const DEFAULT_MAX_PATH_LENGTH = 240;
export const DEFAULT_WINDOWS_ROOT = ["C:", "Projects", "App"].join("\\");
export const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const DEFAULT_IGNORED_DIRS: readonly string[] = [
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".cache",
  ".turbo",
];

const VALID_PLATFORMS = new Set<string>(["windows", "linux", "macos"]);
const VALID_RULE_LEVELS = new Set<string>(["error", "warning", "off"]);
const ALLOWED_CONFIG_KEYS = new Set<string>([
  "platforms",
  "strict",
  "maxPathLength",
  "windowsRoot",
  "ignore",
  "rules",
  "maxFileSizeBytes",
]);

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

function validatePlatformList(value: unknown, source: string): TargetPlatform[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ConfigValidationError(
      `${source}: "platforms" must be a non-empty array of "windows", "linux", or "macos".`
    );
  }
  const seen = new Set<TargetPlatform>();
  for (const item of value) {
    if (typeof item !== "string" || !VALID_PLATFORMS.has(item)) {
      throw new ConfigValidationError(
        `${source}: Invalid platform "${String(item)}". Expected one of: windows, linux, macos.`
      );
    }
    seen.add(item as TargetPlatform);
  }
  return Array.from(seen);
}

function validateStringArray(value: unknown, field: string, source: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new ConfigValidationError(`${source}: "${field}" must be an array of strings.`);
  }
  return [...value];
}

function validateRulesMap(
  value: unknown,
  knownRuleIds: ReadonlySet<string>,
  source: string
): Record<string, RuleLevel> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigValidationError(`${source}: "rules" must be an object mapping rule IDs to levels.`);
  }
  const out: Record<string, RuleLevel> = {};
  for (const [ruleId, level] of Object.entries(value as Record<string, unknown>)) {
    if (!knownRuleIds.has(ruleId)) {
      throw new ConfigValidationError(
        `${source}: Unknown rule "${ruleId}" in "rules". Run "os-lint --list-rules" to see valid rule IDs.`
      );
    }
    if (typeof level !== "string" || !VALID_RULE_LEVELS.has(level)) {
      throw new ConfigValidationError(
        `${source}: Invalid level "${String(level)}" for rule "${ruleId}". Expected "error", "warning", or "off".`
      );
    }
    out[ruleId] = level as RuleLevel;
  }
  return out;
}

export function validateConfigObject(
  raw: unknown,
  knownRuleIds: ReadonlySet<string>,
  source: string
): OsLintConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ConfigValidationError(`${source}: Configuration must be a JSON object.`);
  }

  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_CONFIG_KEYS.has(key)) {
      throw new ConfigValidationError(
        `${source}: Unknown configuration key "${key}". Allowed keys: ${Array.from(ALLOWED_CONFIG_KEYS).join(", ")}.`
      );
    }
  }

  const validated: OsLintConfig = {};
  if (obj["platforms"] !== undefined) {
    validated.platforms = validatePlatformList(obj["platforms"], source);
  }
  if (obj["strict"] !== undefined) {
    if (typeof obj["strict"] !== "boolean") {
      throw new ConfigValidationError(`${source}: "strict" must be a boolean.`);
    }
    validated.strict = obj["strict"];
  }
  if (obj["maxPathLength"] !== undefined) {
    const val = obj["maxPathLength"];
    if (typeof val !== "number" || !Number.isInteger(val) || val < 1) {
      throw new ConfigValidationError(`${source}: "maxPathLength" must be a positive integer.`);
    }
    validated.maxPathLength = val;
  }
  if (obj["windowsRoot"] !== undefined) {
    if (typeof obj["windowsRoot"] !== "string" || obj["windowsRoot"].trim() === "") {
      throw new ConfigValidationError(`${source}: "windowsRoot" must be a non-empty string.`);
    }
    validated.windowsRoot = obj["windowsRoot"];
  }
  if (obj["ignore"] !== undefined) {
    validated.ignore = validateStringArray(obj["ignore"], "ignore", source);
  }
  if (obj["maxFileSizeBytes"] !== undefined) {
    const val = obj["maxFileSizeBytes"];
    if (typeof val !== "number" || !Number.isInteger(val) || val < 1024) {
      throw new ConfigValidationError(
        `${source}: "maxFileSizeBytes" must be an integer >= 1024.`
      );
    }
    validated.maxFileSizeBytes = val;
  }
  if (obj["rules"] !== undefined) {
    validated.rules = validateRulesMap(obj["rules"], knownRuleIds, source);
  }

  return validated;
}

export async function loadAndResolveConfig(
  options: ScanOptions,
  fs: FileSystemProvider,
  knownRuleIds: ReadonlySet<string>,
  defaultRules: ReadonlyMap<string, RuleLevel>
): Promise<ResolvedConfig> {
  const cwd = resolvePath(options.cwd ?? process.cwd());
  const configPath = resolvePath(cwd, "oslint.config.json");

  let fileConfig: OsLintConfig = {};
  let configFilePath: string | null = null;

  try {
    const buf = await fs.readFile(configPath);
    const decoded = decodeUtf8Strict(buf);
    if (decoded === null) {
      throw new ConfigValidationError("oslint.config.json is not valid UTF-8.");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(decoded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ConfigValidationError(`oslint.config.json contains invalid JSON: ${msg}`);
    }
    fileConfig = validateConfigObject(parsed, knownRuleIds, "oslint.config.json");
    configFilePath = configPath;
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      throw err;
    }
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code !== "ENOENT") {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ConfigValidationError(`Failed to read oslint.config.json: ${msg}`);
    }
  }

  // Validate programmatic/CLI options as well
  const cliPlatforms =
    options.platforms !== undefined
      ? validatePlatformList(options.platforms, "CLI/API options")
      : undefined;

  if (options.maxPathLength !== undefined) {
    if (!Number.isInteger(options.maxPathLength) || options.maxPathLength < 1) {
      throw new ConfigValidationError(
        `CLI/API options: "maxPathLength" must be a positive integer.`
      );
    }
  }

  if (options.windowsRoot !== undefined && options.windowsRoot.trim() === "") {
    throw new ConfigValidationError(
      `CLI/API options: "windowsRoot" must be a non-empty string.`
    );
  }

  const cliRules =
    options.rules !== undefined
      ? validateRulesMap(options.rules, knownRuleIds, "CLI/API options")
      : undefined;

  const mergedRules = new Map<string, RuleLevel>(defaultRules);
  if (fileConfig.rules) {
    for (const [id, level] of Object.entries(fileConfig.rules)) {
      mergedRules.set(id, level);
    }
  }
  if (cliRules) {
    for (const [id, level] of Object.entries(cliRules)) {
      mergedRules.set(id, level);
    }
  }
  if (options.customRules) {
    for (const rule of options.customRules) {
      if (!mergedRules.has(rule.meta.id)) {
        mergedRules.set(rule.meta.id, rule.meta.defaultSeverity);
      }
    }
  }

  const mergedIgnore: string[] = [
    ...(fileConfig.ignore ?? []),
    ...(options.ignore ?? []),
  ];

  return {
    cwd,
    platforms: cliPlatforms ?? fileConfig.platforms ?? DEFAULT_PLATFORMS,
    strict: options.strict ?? fileConfig.strict ?? false,
    maxPathLength: options.maxPathLength ?? fileConfig.maxPathLength ?? DEFAULT_MAX_PATH_LENGTH,
    windowsRoot: options.windowsRoot ?? fileConfig.windowsRoot ?? DEFAULT_WINDOWS_ROOT,
    ignore: mergedIgnore,
    rules: mergedRules,
    maxFileSizeBytes:
      options.maxFileSizeBytes ?? fileConfig.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES,
    configFilePath,
  };
}

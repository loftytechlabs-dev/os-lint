import type { Rule, RuleLevel, RuleMeta } from "../types.js";
import { caseCollisionRule } from "./case-collision.js";
import { importCaseMismatchRule } from "./import-case-mismatch.js";
import { longWindowsPathRule } from "./long-windows-path.js";
import { missingExecutableBitRule } from "./missing-executable-bit.js";
import { noHardcodedAbsolutePathsRule } from "./no-hardcoded-absolute-paths.js";
import { noHardcodedHomeDirectoryRule } from "./no-hardcoded-home-directory.js";
import { noHardcodedTempDirectoryRule } from "./no-hardcoded-temp-directory.js";
import { noInlineEnvRule } from "./no-inline-env.js";
import { noManualPathSeparatorsRule } from "./no-manual-path-separators.js";
import { noPlatformSpecificExecutableRule } from "./no-platform-specific-executable.js";
import { noPosixSubshellRule } from "./no-posix-subshell.js";
import { noShellSpecificExpansionRule } from "./no-shell-specific-expansion.js";
import { noUnixCommandsRule } from "./no-unix-commands.js";
import { noUnportableChildProcessRule } from "./no-unportable-child-process.js";
import { noUnportableNullDeviceRule } from "./no-unportable-null-device.js";
import { noUnportableScriptPathsRule } from "./no-unportable-script-paths.js";
import { noUnportableShellGlobsRule } from "./no-unportable-shell-globs.js";
import { noWindowsOnlyCommandsRule } from "./no-windows-only-commands.js";
import { platformSpecificDependencyRule } from "./platform-specific-dependency.js";
import { reservedWindowsNamesRule } from "./reserved-windows-names.js";
import { shebangCrlfRule } from "./shebang-crlf.js";
import { symlinkPortabilityRule } from "./symlink-portability.js";

export const MANDATORY_RULES: readonly Rule[] = [
  noInlineEnvRule,
  noUnixCommandsRule,
  noPosixSubshellRule,
  reservedWindowsNamesRule,
  caseCollisionRule,
  importCaseMismatchRule,
  longWindowsPathRule,
];

export const ADVANCED_RULES: readonly Rule[] = [
  noWindowsOnlyCommandsRule,
  noShellSpecificExpansionRule,
  noUnportableScriptPathsRule,
  noUnportableShellGlobsRule,
  noUnportableNullDeviceRule,
  noHardcodedAbsolutePathsRule,
  noManualPathSeparatorsRule,
  noHardcodedTempDirectoryRule,
  noHardcodedHomeDirectoryRule,
  noPlatformSpecificExecutableRule,
  noUnportableChildProcessRule,
  shebangCrlfRule,
  missingExecutableBitRule,
  symlinkPortabilityRule,
  platformSpecificDependencyRule,
];

export const BUILTIN_RULES: readonly Rule[] = [...MANDATORY_RULES, ...ADVANCED_RULES];

export function createRuleRegistry(customRules: readonly Rule[] = []): {
  rules: readonly Rule[];
  ruleMap: ReadonlyMap<string, Rule>;
  knownRuleIds: ReadonlySet<string>;
  defaultLevels: ReadonlyMap<string, RuleLevel>;
  getMetaList(): readonly RuleMeta[];
} {
  const ruleMap = new Map<string, Rule>();
  for (const rule of BUILTIN_RULES) {
    ruleMap.set(rule.meta.id, rule);
  }
  for (const rule of customRules) {
    ruleMap.set(rule.meta.id, rule);
  }

  const rules = Array.from(ruleMap.values());
  const knownRuleIds = new Set(ruleMap.keys());
  const defaultLevels = new Map<string, RuleLevel>();
  for (const rule of rules) {
    defaultLevels.set(rule.meta.id, rule.meta.defaultSeverity);
  }

  return {
    rules,
    ruleMap,
    knownRuleIds,
    defaultLevels,
    getMetaList: () => rules.map((r) => r.meta),
  };
}

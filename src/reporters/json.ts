import { PACKAGE_VERSION } from "../core/engine.js";
import type { RuleMeta, ScanResult } from "../types.js";

export function formatJsonReport(result: ScanResult): string {
  return JSON.stringify(result, null, 2);
}

export function formatJsonError(code: string, message: string): string {
  return JSON.stringify(
    {
      version: PACKAGE_VERSION,
      schemaVersion: 1,
      status: "incomplete",
      error: {
        code,
        message,
      },
    },
    null,
    2
  );
}

export function formatJsonRuleList(rules: readonly RuleMeta[]): string {
  return JSON.stringify(
    {
      version: PACKAGE_VERSION,
      schemaVersion: 1,
      rules,
    },
    null,
    2
  );
}

export function formatJsonRuleExplain(rule: RuleMeta): string {
  return JSON.stringify(
    {
      version: PACKAGE_VERSION,
      schemaVersion: 1,
      rule,
    },
    null,
    2
  );
}

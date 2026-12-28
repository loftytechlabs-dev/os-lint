import type { Rule } from "../types.js";
import { sanitizeTerminalText } from "../utils/paths.js";

const RESERVED_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FORBIDDEN_WINDOWS_CHARS_RE = /[<>:"/\\|?*]/;

function inspectSegment(name: string): { reason: string; suggestion: string } | null {
  // Check control characters 0x00 - 0x1F
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code >= 0 && code <= 0x1f) {
      return {
        reason: `Filename contains ASCII control character 0x${code.toString(16).padStart(2, "0")}, which is forbidden on Windows.`,
        suggestion: "Rename the entry to remove all control characters.",
      };
    }
  }

  if (FORBIDDEN_WINDOWS_CHARS_RE.test(name)) {
    return {
      reason: "Filename contains a character forbidden on Windows filesystems (< > : \" / \\ | ? *).",
      suggestion: "Rename the entry without Windows-forbidden characters.",
    };
  }

  if (name.endsWith(".") && name !== "." && name !== "..") {
    return {
      reason: "Filename ends with a trailing dot, which Windows strips or rejects.",
      suggestion: `Rename "${sanitizeTerminalText(name)}" to remove trailing dots.`,
    };
  }

  if (name.endsWith(" ")) {
    return {
      reason: "Filename ends with a trailing space, which Windows strips or rejects.",
      suggestion: `Rename "${sanitizeTerminalText(name)}" to remove trailing spaces.`,
    };
  }

  if (RESERVED_DEVICE_RE.test(name)) {
    return {
      reason: `"${sanitizeTerminalText(name)}" uses a reserved Windows DOS device name (CON, PRN, AUX, NUL, COM1-COM9, LPT1-LPT9).`,
      suggestion: `Rename "${sanitizeTerminalText(name)}" to avoid Windows reserved device names.`,
    };
  }

  return null;
}

export const reservedWindowsNamesRule: Rule = {
  meta: {
    id: "reserved-windows-names",
    title: "Disallow Windows-reserved filenames and invalid characters",
    category: "filesystem",
    defaultSeverity: "error",
    platforms: ["windows"],
    description:
      "Detects filenames and directory names using Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9), trailing dots or spaces, forbidden characters, or control characters.",
    rationale:
      "Windows filesystems and Win32 APIs reject or misinterpret reserved device names, trailing dots/spaces, and characters such as : * ? < > |, causing git checkout and build failures.",
    remediation: "Rename the affected file or directory to a Windows-safe name.",
    fixSafety: "review-required",
    mandatory: true,
  },
  run(context) {
    for (const dir of context.index.directories) {
      if (dir.relativePath === "") continue;
      const issue = inspectSegment(dir.name);
      if (issue) {
        context.report({
          platforms: ["windows"],
          file: dir.relativePath,
          location: null,
          expression: dir.name,
          message: issue.reason,
          remediation: issue.suggestion,
          suggestion: issue.suggestion,
          fix: {
            description: issue.suggestion,
            safety: "review-required",
            location: null,
          },
        });
      }
    }

    for (const file of context.index.files) {
      const issue = inspectSegment(file.name);
      if (issue) {
        context.report({
          platforms: ["windows"],
          file: file.relativePath,
          location: null,
          expression: file.name,
          message: issue.reason,
          remediation: issue.suggestion,
          suggestion: issue.suggestion,
          fix: {
            description: issue.suggestion,
            safety: "review-required",
            location: null,
          },
        });
      }
    }
  },
};

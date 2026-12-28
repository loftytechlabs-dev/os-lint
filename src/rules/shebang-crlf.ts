import type { Rule } from "../types.js";

const SHEBANG_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".sh",
  ".bash",
  ".py",
  ".rb",
  ".pl",
]);

export const shebangCrlfRule: Rule = {
  meta: {
    id: "shebang-crlf",
    title: "Disallow CRLF line endings on shebang (#!) lines",
    category: "repository",
    defaultSeverity: "error",
    platforms: ["linux", "macos"],
    description:
      "Detects files starting with a `#!` shebang whose first line ends with `\\r\\n` (CRLF).",
    rationale:
      "Unix kernels include the trailing `\\r` in the interpreter path, causing `/usr/bin/env: 'node\\r': No such file or directory` errors on Linux and macOS.",
    remediation: "Convert the file to LF (`\\n`) line endings and enforce `* text=auto eol=lf` in `.gitattributes`.",
    fixSafety: "safe",
    mandatory: false,
  },
  async runOnFile(file, context) {
    if (!SHEBANG_EXTENSIONS.has(file.extension) && file.extension !== "") return;
    const content = await context.readTextFile(file.relativePath);
    if (content === null) return;
    if (!content.startsWith("#!")) return;

    const newlineIdx = content.indexOf("\n");
    const hasCrBeforeLf =
      (newlineIdx > 0 && content[newlineIdx - 1] === "\r") ||
      (newlineIdx === -1 && content.includes("\r"));

    if (hasCrBeforeLf) {
      const firstLineEnd = newlineIdx === -1 ? content.length : newlineIdx;
      const firstLine = content.slice(0, firstLineEnd).replace(/\r$/, "");
      context.report({
        platforms: ["linux", "macos"],
        file: file.relativePath,
        location: { line: 1, column: 1 },
        expression: firstLine,
        message: "Shebang line ends with CRLF (`\\r\\n`), which breaks execution on Linux and macOS.",
        remediation: "Convert line endings to LF (`\\n`).",
        suggestion: `${firstLine}\\n`,
        fix: {
          description: "Replace CRLF with LF on the shebang line.",
          safety: "safe",
          location: { line: 1, column: 1 },
        },
      });
    }
  },
};

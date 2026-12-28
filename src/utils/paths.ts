import type { LineIndex, SourceLocation } from "../types.js";

export function toPosixPath(input: string): string {
  return input.replace(/\\/g, "/");
}

export function joinPosix(...segments: string[]): string {
  const filtered: string[] = [];
  for (const seg of segments) {
    if (seg === "" || seg === ".") continue;
    const normalized = toPosixPath(seg).replace(/^\/+|\/+$/g, "");
    if (normalized !== "") {
      filtered.push(normalized);
    }
  }
  return filtered.join("/");
}

export function dirnamePosix(relativePath: string): string {
  const normalized = toPosixPath(relativePath).replace(/\/+$/g, "");
  const idx = normalized.lastIndexOf("/");
  if (idx === -1) return "";
  return normalized.slice(0, idx);
}

export function basenamePosix(relativePath: string): string {
  const normalized = toPosixPath(relativePath).replace(/\/+$/g, "");
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

export function extnameLower(nameOrPath: string): string {
  const base = basenamePosix(nameOrPath);
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex <= 0) return "";
  return base.slice(dotIndex).toLowerCase();
}

export function resolvePosixRelative(fromDir: string, targetRelative: string): string | null {
  const parts = fromDir === "" ? [] : fromDir.split("/").filter(Boolean);
  const targetParts = toPosixPath(targetRelative).split("/");
  for (const part of targetParts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) {
        return null; // Escapes project root
      }
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

/**
 * Strips ANSI escape sequences and dangerous control characters to prevent
 * terminal escape-sequence injection when printing untrusted filenames/code.
 */
export function sanitizeTerminalText(input: string, preserveNewlines = false): string {
  // Remove CSI/OSC ANSI escape sequences first
  const withoutAnsi = input
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");

  let out = "";
  for (let i = 0; i < withoutAnsi.length; i++) {
    const code = withoutAnsi.charCodeAt(i);
    if (code === 0x0a && preserveNewlines) {
      out += "\n";
    } else if (code === 0x0d && preserveNewlines) {
      // normalize CR in multiline text
      continue;
    } else if (code === 0x09) {
      out += "  ";
    } else if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    } else if (code === 0x202e || code === 0x202d || code === 0x202a || code === 0x202b || code === 0x202c) {
      // Strip Unicode bidi override controls
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      out += withoutAnsi[i];
    }
  }
  return out;
}

export function computeLineIndex(content: string): LineIndex {
  const lineStarts: number[] = [0];
  for (let i = 0; i < content.length; i++) {
    const ch = content.charCodeAt(i);
    if (ch === 0x0a) {
      lineStarts.push(i + 1);
    } else if (ch === 0x0d) {
      if (i + 1 < content.length && content.charCodeAt(i + 1) === 0x0a) {
        i++;
      }
      lineStarts.push(i + 1);
    }
  }
  return { lineStarts, length: content.length };
}

export function offsetToLocation(index: LineIndex, offset: number): SourceLocation {
  const clamped = Math.max(0, Math.min(offset, index.length));
  const starts = index.lineStarts;
  let low = 0;
  let high = starts.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const start = starts[mid]!;
    if (start <= clamped) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const lineIdx = Math.max(0, high);
  const lineStart = starts[lineIdx] ?? 0;
  return {
    line: lineIdx + 1,
    column: clamped - lineStart + 1,
  };
}

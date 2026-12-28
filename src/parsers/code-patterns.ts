/**
 * Lightweight lexical helper for JS/TS source analysis.
 * Strips comments when scanning for expressions while preserving exact character offsets.
 * Does NOT perform full AST parsing or type-based semantic analysis.
 */

export interface CodeSpan {
  offset: number;
  endOffset: number;
  text: string;
}

export interface StringLiteralSpan {
  value: string;
  quoteOffset: number;
  endOffset: number;
  quote: "'" | '"' | "`";
  hasInterpolation: boolean;
}

/**
 * Masks comments (`//...` and `/*...*\/`) with spaces so character offsets
 * remain identical to the original source while preventing false matches in comments.
 */
export function maskCommentsPreserveOffsets(source: string): string {
  // Fast path: if no `//` or `/*` appears anywhere in source, return as-is with zero allocations
  if (!source.includes("//") && !source.includes("/*")) {
    return source;
  }

  let out = "";
  let lastCopied = 0;
  let i = 0;
  let quote: "'" | '"' | "`" | null = null;

  while (i < source.length) {
    const ch = source[i]!;
    if (quote !== null) {
      if (ch === "\\" && i + 1 < source.length) {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      i++;
      continue;
    }

    if (ch === "/" && source[i + 1] === "/") {
      out += source.slice(lastCopied, i);
      const start = i;
      i += 2;
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") {
        i++;
      }
      out += " ".repeat(i - start);
      lastCopied = i;
      continue;
    }

    if (ch === "/" && source[i + 1] === "*") {
      out += source.slice(lastCopied, i);
      let replacement = "  ";
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          replacement += "  ";
          i += 2;
          break;
        }
        const cc = source[i]!;
        replacement += cc === "\n" || cc === "\r" ? cc : " ";
        i++;
      }
      out += replacement;
      lastCopied = i;
      continue;
    }

    i++;
  }

  if (lastCopied === 0) return source;
  return out + source.slice(lastCopied);
}

export function extractStringLiterals(maskedSource: string): StringLiteralSpan[] {
  const literals: StringLiteralSpan[] = [];
  let i = 0;

  while (i < maskedSource.length) {
    const ch = maskedSource[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const start = i;
      const quote = ch;
      i++;
      let val = "";
      let hasInterpolation = false;
      while (i < maskedSource.length) {
        const sc = maskedSource[i]!;
        if (sc === "\\" && i + 1 < maskedSource.length) {
          const next = maskedSource[i + 1]!;
          if (next === "n") val += "\n";
          else if (next === "r") val += "\r";
          else if (next === "t") val += "\t";
          else val += next;
          i += 2;
          continue;
        }
        if (quote === "`" && sc === "$" && maskedSource[i + 1] === "{") {
          hasInterpolation = true;
        }
        if (sc === quote) {
          i++;
          break;
        }
        if (quote !== "`" && (sc === "\n" || sc === "\r")) {
          break;
        }
        val += sc;
        i++;
      }
      literals.push({
        value: val,
        quoteOffset: start,
        endOffset: i,
        quote,
        hasInterpolation,
      });
      continue;
    }
    i++;
  }

  return literals;
}

const PLATFORM_GUARD_RE =
  /\b(?:process\.platform|os\.platform\s*\(\s*\)|platform)\s*(?:===?|!==?|\.startsWith|\.includes)\s*['"](win32|darwin|linux|freebsd|openbsd|sunos|aix)['"]|\b(?:isWindows|isWin|isMac|isMacOS|isDarwin|isLinux|isUnix|isPosix)\b/;

/**
 * Checks whether an offset sits inside or immediately governed by a platform check
 * (same line ternary, enclosing `if (...) { ... }` block, or preceding 400 chars).
 */
export function hasNearbyPlatformGuard(maskedSource: string, offset: number): boolean {
  const windowStart = Math.max(0, offset - 350);
  const before = maskedSource.slice(windowStart, offset);

  // Same-line ternary guard
  const lineStart = maskedSource.lastIndexOf("\n", offset - 1) + 1;
  const sameLineBefore = maskedSource.slice(lineStart, offset);
  if (PLATFORM_GUARD_RE.test(sameLineBefore)) {
    return true;
  }

  // Enclosing brace or recent if/switch branch
  const lastGuardIdx = searchLastRegexIndex(before, PLATFORM_GUARD_RE);
  if (lastGuardIdx === -1) return false;

  // Verify brace depth from the guard to offset has not exited all blocks if it was an `if`
  const sliceAfterGuard = before.slice(lastGuardIdx);
  let depth = 0;
  let sawOpen = false;
  for (let i = 0; i < sliceAfterGuard.length; i++) {
    const ch = sliceAfterGuard[i]!;
    if (ch === "{") {
      depth++;
      sawOpen = true;
    } else if (ch === "}") {
      depth--;
    }
  }
  if (sawOpen && depth <= 0) {
    // Allow `else { ... }` immediately following the guarded block
    if (/^\s*\}\s*else\b/.test(sliceAfterGuard.slice(sliceAfterGuard.indexOf("}")))) {
      return true;
    }
    return false;
  }

  return true;
}

function searchLastRegexIndex(text: string, re: RegExp): number {
  const globalRe = new RegExp(re.source, "g");
  let last = -1;
  let m: RegExpExecArray | null;
  while ((m = globalRe.exec(text)) !== null) {
    last = m.index;
  }
  return last;
}

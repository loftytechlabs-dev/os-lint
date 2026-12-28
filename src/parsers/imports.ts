export type ImportKind = "static-import" | "re-export" | "dynamic-import" | "require";

export interface ExtractedImport {
  kind: ImportKind;
  specifier: string;
  /** Offset of the opening quote of the specifier literal */
  quoteOffset: number;
  /** Offset of the first character inside the quotes */
  specifierOffset: number;
  /** Full statement/expression snippet */
  raw: string;
}

type TokenKind = "ident" | "string" | "punct" | "template-no-sub" | "template-head" | "eof";

interface JsToken {
  kind: TokenKind;
  value: string;
  offset: number;
  endOffset: number;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "delete",
  "void",
  "typeof",
  "yield",
  "await",
  "in",
  "instanceof",
  "new",
  "else",
  "do",
  "of",
  "export",
  "default",
]);

function canPrecedeRegex(prev: JsToken | null): boolean {
  if (!prev) return true;
  if (prev.kind === "ident") {
    return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  }
  if (prev.kind === "punct") {
    return (
      prev.value !== ")" &&
      prev.value !== "]" &&
      prev.value !== "++" &&
      prev.value !== "--"
    );
  }
  return false;
}

function isIdentStart(ch: string): boolean {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    ch === "_" ||
    ch === "$" ||
    ch.charCodeAt(0) > 127
  );
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

/**
 * Tokenizes JS/TS source skipping comments, string contents, regex literals,
 * and handling template literal expressions accurately without backtracking.
 */
function tokenizeJsSource(source: string): JsToken[] {
  const tokens: JsToken[] = [];
  let i = 0;
  let prevToken: JsToken | null = null;
  const templateBraceDepthStack: number[] = [];
  let braceDepth = 0;

  const push = (tok: JsToken) => {
    tokens.push(tok);
    prevToken = tok;
  };

  while (i < source.length) {
    const ch = source[i]!;

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }

    // Line comment
    if (ch === "/" && source[i + 1] === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }

    // Block comment
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i + 1 < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        i++;
      }
      i = Math.min(source.length, i + 2);
      continue;
    }

    // Regex literal vs division operator
    if (ch === "/" && canPrecedeRegex(prevToken)) {
      i++;
      let inClass = false;
      while (i < source.length) {
        const rc = source[i]!;
        if (rc === "\\" && i + 1 < source.length) {
          i += 2;
          continue;
        }
        if (rc === "[") inClass = true;
        else if (rc === "]") inClass = false;
        else if (rc === "/" && !inClass) {
          i++;
          while (i < source.length && isIdentStart(source[i]!)) i++;
          break;
        } else if (rc === "\n" || rc === "\r") {
          break;
        }
        i++;
      }
      push({ kind: "punct", value: "REGEX", offset: i, endOffset: i });
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const start = i;
      const quote = ch;
      i++;
      let val = "";
      while (i < source.length) {
        const sc = source[i]!;
        if (sc === "\\" && i + 1 < source.length) {
          const next = source[i + 1]!;
          if (next === "n") val += "\n";
          else if (next === "r") val += "\r";
          else if (next === "t") val += "\t";
          else val += next;
          i += 2;
          continue;
        }
        if (sc === quote) {
          i++;
          break;
        }
        if (sc === "\n" || sc === "\r") {
          break;
        }
        val += sc;
        i++;
      }
      push({ kind: "string", value: val, offset: start, endOffset: i });
      continue;
    }

    // Template literal start
    if (ch === "`") {
      const start = i;
      i++;
      let val = "";
      let hasSub = false;
      while (i < source.length) {
        const tc = source[i]!;
        if (tc === "\\" && i + 1 < source.length) {
          val += source[i + 1]!;
          i += 2;
          continue;
        }
        if (tc === "$" && source[i + 1] === "{") {
          hasSub = true;
          i += 2;
          braceDepth++;
          templateBraceDepthStack.push(braceDepth);
          break;
        }
        if (tc === "`") {
          i++;
          break;
        }
        val += tc;
        i++;
      }
      push({
        kind: hasSub ? "template-head" : "template-no-sub",
        value: val,
        offset: start,
        endOffset: i,
      });
      continue;
    }

    // Closing brace: check if returning into a template literal
    if (ch === "}") {
      const top = templateBraceDepthStack[templateBraceDepthStack.length - 1];
      if (top !== undefined && braceDepth === top) {
        templateBraceDepthStack.pop();
        braceDepth--;
        i++;
        // Continue scanning template tail
        while (i < source.length) {
          const tc = source[i]!;
          if (tc === "\\" && i + 1 < source.length) {
            i += 2;
            continue;
          }
          if (tc === "$" && source[i + 1] === "{") {
            i += 2;
            braceDepth++;
            templateBraceDepthStack.push(braceDepth);
            break;
          }
          if (tc === "`") {
            i++;
            break;
          }
          i++;
        }
        push({ kind: "punct", value: "}", offset: i, endOffset: i });
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      push({ kind: "punct", value: "}", offset: i, endOffset: i + 1 });
      i++;
      continue;
    }

    if (ch === "{") {
      braceDepth++;
      push({ kind: "punct", value: "{", offset: i, endOffset: i + 1 });
      i++;
      continue;
    }

    // Identifiers & keywords
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < source.length && isIdentPart(source[i]!)) {
        i++;
      }
      push({ kind: "ident", value: source.slice(start, i), offset: start, endOffset: i });
      continue;
    }

    // Numbers (skip cleanly so `1.2` or hex doesn't split weirdly)
    if (ch >= "0" && ch <= "9") {
      const start = i;
      i++;
      while (i < source.length && (isIdentPart(source[i]!) || source[i] === ".")) {
        i++;
      }
      push({ kind: "punct", value: "NUM", offset: start, endOffset: i });
      continue;
    }

    // Multi-char punctuators we care about
    if ((ch === "+" && source[i + 1] === "+") || (ch === "-" && source[i + 1] === "-")) {
      push({ kind: "punct", value: source.slice(i, i + 2), offset: i, endOffset: i + 2 });
      i += 2;
      continue;
    }
    if (ch === "?" && source[i + 1] === ".") {
      push({ kind: "punct", value: "?.", offset: i, endOffset: i + 2 });
      i += 2;
      continue;
    }

    push({ kind: "punct", value: ch, offset: i, endOffset: i + 1 });
    i++;
  }

  return tokens;
}

function isStaticStringToken(
  tok: JsToken | undefined
): tok is JsToken & { kind: "string" | "template-no-sub" } {
  return tok !== undefined && (tok.kind === "string" || tok.kind === "template-no-sub");
}

export function extractImports(source: string): ExtractedImport[] {
  const tokens = tokenizeJsSource(source);
  const results: ExtractedImport[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = i > 0 ? tokens[i - 1]! : null;
    const isPropertyAccess = prev?.kind === "punct" && (prev.value === "." || prev.value === "?.");

    if (tok.kind === "ident" && tok.value === "import" && !isPropertyAccess) {
      const next = tokens[i + 1];
      if (!next) continue;

      // Dynamic import("./foo")
      if (next.kind === "punct" && next.value === "(") {
        const arg = tokens[i + 2];
        const afterArg = tokens[i + 3];
        if (
          isStaticStringToken(arg) &&
          afterArg &&
          afterArg.kind === "punct" &&
          (afterArg.value === ")" || afterArg.value === ",")
        ) {
          results.push({
            kind: "dynamic-import",
            specifier: arg.value,
            quoteOffset: arg.offset,
            specifierOffset: arg.offset + 1,
            raw: source.slice(tok.offset, afterArg.endOffset),
          });
        }
        continue;
      }

      // Side-effect import: import "./foo"
      if (isStaticStringToken(next)) {
        results.push({
          kind: "static-import",
          specifier: next.value,
          quoteOffset: next.offset,
          specifierOffset: next.offset + 1,
          raw: source.slice(tok.offset, next.endOffset),
        });
        continue;
      }

      // Skip `import.meta`
      if (next.kind === "punct" && next.value === ".") {
        continue;
      }

      // Static import ... from "./foo" (handles multiline, braces, type imports)
      let j = i + 1;
      let braceNest = 0;
      while (j < tokens.length) {
        const cur = tokens[j]!;
        if (cur.kind === "punct") {
          if (cur.value === "{") braceNest++;
          else if (cur.value === "}") braceNest = Math.max(0, braceNest - 1);
          else if (cur.value === ";" && braceNest === 0) break;
        }
        if (cur.kind === "ident" && cur.value === "from" && braceNest === 0) {
          const spec = tokens[j + 1];
          if (isStaticStringToken(spec)) {
            results.push({
              kind: "static-import",
              specifier: spec.value,
              quoteOffset: spec.offset,
              specifierOffset: spec.offset + 1,
              raw: source.slice(tok.offset, spec.endOffset),
            });
          }
          break;
        }
        // Guard against stray `import` without `from` eating into next statement
        if (
          braceNest === 0 &&
          cur.kind === "ident" &&
          (cur.value === "import" || cur.value === "export" || cur.value === "function" || cur.value === "const" || cur.value === "let" || cur.value === "var" || cur.value === "class")
        ) {
          break;
        }
        j++;
      }
      continue;
    }

    // Re-export: export ... from "./foo"
    if (tok.kind === "ident" && tok.value === "export" && !isPropertyAccess) {
      let j = i + 1;
      let braceNest = 0;
      while (j < tokens.length) {
        const cur = tokens[j]!;
        if (cur.kind === "punct") {
          if (cur.value === "{") braceNest++;
          else if (cur.value === "}") braceNest = Math.max(0, braceNest - 1);
          else if (cur.value === ";" && braceNest === 0) break;
        }
        if (cur.kind === "ident" && cur.value === "from" && braceNest === 0) {
          const spec = tokens[j + 1];
          if (isStaticStringToken(spec)) {
            results.push({
              kind: "re-export",
              specifier: spec.value,
              quoteOffset: spec.offset,
              specifierOffset: spec.offset + 1,
              raw: source.slice(tok.offset, spec.endOffset),
            });
          }
          break;
        }
        if (
          braceNest === 0 &&
          cur.kind === "ident" &&
          (cur.value === "function" ||
            cur.value === "const" ||
            cur.value === "let" ||
            cur.value === "var" ||
            cur.value === "class" ||
            cur.value === "interface" ||
            cur.value === "enum" ||
            cur.value === "default" ||
            cur.value === "import" ||
            cur.value === "export")
        ) {
          break;
        }
        j++;
      }
      continue;
    }

    // CommonJS require("./foo")
    if (tok.kind === "ident" && tok.value === "require" && !isPropertyAccess) {
      // Avoid `function require(...)` declaration
      if (prev?.kind === "ident" && prev.value === "function") continue;
      const next = tokens[i + 1];
      const arg = tokens[i + 2];
      const afterArg = tokens[i + 3];
      if (
        next?.kind === "punct" &&
        next.value === "(" &&
        isStaticStringToken(arg) &&
        afterArg?.kind === "punct" &&
        afterArg.value === ")"
      ) {
        results.push({
          kind: "require",
          specifier: arg.value,
          quoteOffset: arg.offset,
          specifierOffset: arg.offset + 1,
          raw: source.slice(tok.offset, afterArg.endOffset),
        });
      }
    }
  }

  return results;
}

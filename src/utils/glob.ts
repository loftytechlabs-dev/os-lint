/**
 * Safe, linear-time glob and .gitignore pattern matcher without catastrophic
 * regex backtracking.
 *
 * Documented supported .gitignore / .oslintignore subset:
 * - Blank lines and `#` comments (escaped `\#` or `\!` supported)
 * - Escaped special characters (`\ `, `\*`, `\?`)
 * - Trailing `/` for directory-only matching
 * - Leading `/` for patterns anchored to the ignore file's directory
 * - Patterns containing `/` elsewhere are also anchored to the ignore file's directory
 * - Patterns without `/` match any path segment basename
 * - `*` (matches anything except `/`), `?` (matches single non-`/` char),
 *   `[abc]` / `[!abc]` character classes, and `**` recursive segment matching
 * - `!` negation lines (last matching rule wins, consistent with gitignore
 *   when parent directory is not excluded)
 */

export interface IgnoreRule {
  baseDir: string; // "" for root, or "packages/app"
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  segments: readonly string[];
}

function unescapeGitignoreLine(raw: string): { text: string; hadTrailingSlash: boolean; negated: boolean; isComment: boolean } {
  let line = raw.replace(/\r$/, "");
  if (line.trim() === "") {
    return { text: "", hadTrailingSlash: false, negated: false, isComment: true };
  }

  // Strip unescaped trailing spaces
  let end = line.length;
  while (end > 0 && line[end - 1] === " ") {
    if (end >= 2 && line[end - 2] === "\\") {
      break;
    }
    end--;
  }
  line = line.slice(0, end);

  if (line === "") {
    return { text: "", hadTrailingSlash: false, negated: false, isComment: true };
  }

  if (line.startsWith("#")) {
    return { text: "", hadTrailingSlash: false, negated: false, isComment: true };
  }

  let negated = false;
  if (line.startsWith("!")) {
    negated = true;
    line = line.slice(1);
  }

  let hadTrailingSlash = false;
  if (line.endsWith("/") && !line.endsWith("\\/")) {
    hadTrailingSlash = true;
    line = line.slice(0, -1);
  }

  return { text: line, hadTrailingSlash, negated, isComment: line === "" };
}

/**
 * Matches a single path segment (no slashes) against a glob segment pattern
 * using dynamic programming / two-pointer linear matching (no regex backtracking).
 */
export function matchSegmentGlob(pattern: string, text: string): boolean {
  const tokens = tokenizeSegmentPattern(pattern);
  return matchTokens(tokens, 0, text, 0, new Map());
}

type SegmentToken =
  | { kind: "literal"; value: string }
  | { kind: "anyOne" }
  | { kind: "anyMany" }
  | { kind: "charClass"; negated: boolean; ranges: readonly (readonly [number, number])[] };

function tokenizeSegmentPattern(pattern: string): SegmentToken[] {
  const tokens: SegmentToken[] = [];
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === "\\") {
      if (i + 1 < pattern.length) {
        tokens.push({ kind: "literal", value: pattern[i + 1]! });
        i += 2;
      } else {
        tokens.push({ kind: "literal", value: "\\" });
        i++;
      }
    } else if (ch === "*") {
      // Collapse consecutive *
      while (i + 1 < pattern.length && pattern[i + 1] === "*") {
        i++;
      }
      tokens.push({ kind: "anyMany" });
      i++;
    } else if (ch === "?") {
      tokens.push({ kind: "anyOne" });
      i++;
    } else if (ch === "[") {
      const close = findClosingBracket(pattern, i + 1);
      if (close === -1) {
        tokens.push({ kind: "literal", value: "[" });
        i++;
      } else {
        const inner = pattern.slice(i + 1, close);
        tokens.push(parseCharClass(inner));
        i = close + 1;
      }
    } else {
      tokens.push({ kind: "literal", value: ch });
      i++;
    }
  }
  return tokens;
}

function findClosingBracket(pattern: string, start: number): number {
  let i = start;
  if (i < pattern.length && (pattern[i] === "!" || pattern[i] === "^")) {
    i++;
  }
  if (i < pattern.length && pattern[i] === "]") {
    i++;
  }
  while (i < pattern.length) {
    if (pattern[i] === "\\" && i + 1 < pattern.length) {
      i += 2;
      continue;
    }
    if (pattern[i] === "]") {
      return i;
    }
    i++;
  }
  return -1;
}

function parseCharClass(inner: string): SegmentToken {
  let idx = 0;
  let negated = false;
  if (inner[0] === "!" || inner[0] === "^") {
    negated = true;
    idx = 1;
  }
  const ranges: [number, number][] = [];
  while (idx < inner.length) {
    let ch = inner[idx]!;
    if (ch === "\\" && idx + 1 < inner.length) {
      ch = inner[idx + 1]!;
      idx += 2;
    } else {
      idx++;
    }
    const startCode = ch.charCodeAt(0);
    if (idx + 1 < inner.length && inner[idx] === "-") {
      let endCh = inner[idx + 1]!;
      let advance = 2;
      if (endCh === "\\" && idx + 2 < inner.length) {
        endCh = inner[idx + 2]!;
        advance = 3;
      }
      const endCode = endCh.charCodeAt(0);
      ranges.push([Math.min(startCode, endCode), Math.max(startCode, endCode)]);
      idx += advance;
    } else {
      ranges.push([startCode, startCode]);
    }
  }
  return { kind: "charClass", negated, ranges };
}

function matchCharClass(token: Extract<SegmentToken, { kind: "charClass" }>, ch: string): boolean {
  const code = ch.charCodeAt(0);
  let matched = false;
  for (const [lo, hi] of token.ranges) {
    if (code >= lo && code <= hi) {
      matched = true;
      break;
    }
  }
  return token.negated ? !matched : matched;
}

function matchTokens(
  tokens: readonly SegmentToken[],
  ti: number,
  text: string,
  si: number,
  memo: Map<number, boolean>
): boolean {
  const key = ti * (text.length + 1) + si;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;

  let result = false;
  if (ti === tokens.length) {
    result = si === text.length;
  } else {
    const token = tokens[ti]!;
    if (token.kind === "anyMany") {
      // Match 0 chars or 1+ chars
      if (matchTokens(tokens, ti + 1, text, si, memo)) {
        result = true;
      } else if (si < text.length && matchTokens(tokens, ti, text, si + 1, memo)) {
        result = true;
      }
    } else if (si < text.length) {
      const ch = text[si]!;
      if (token.kind === "anyOne") {
        result = matchTokens(tokens, ti + 1, text, si + 1, memo);
      } else if (token.kind === "literal") {
        result = ch === token.value && matchTokens(tokens, ti + 1, text, si + 1, memo);
      } else {
        result = matchCharClass(token, ch) && matchTokens(tokens, ti + 1, text, si + 1, memo);
      }
    }
  }

  memo.set(key, result);
  return result;
}

/**
 * Matches path segments against pattern segments supporting `**`.
 */
export function matchPathSegments(patternSegs: readonly string[], pathSegs: readonly string[]): boolean {
  const m = patternSegs.length;
  const n = pathSegs.length;
  const dp: boolean[][] = Array.from({ length: m + 1 }, () => new Array<boolean>(n + 1).fill(false));
  dp[0]![0] = true;

  for (let i = 1; i <= m; i++) {
    if (patternSegs[i - 1] === "**" && i < m) {
      dp[i]![0] = dp[i - 1]![0]!;
    }
  }

  for (let i = 1; i <= m; i++) {
    const pSeg = patternSegs[i - 1]!;
    for (let j = 1; j <= n; j++) {
      if (pSeg === "**") {
        if (i === m) {
          // Trailing `/**` matches 1+ segments inside the directory, not the directory itself
          dp[i]![j] = dp[i - 1]![j - 1]! || dp[i]![j - 1]!;
        } else {
          dp[i]![j] = dp[i - 1]![j]! || dp[i]![j - 1]!;
        }
      } else if (dp[i - 1]![j - 1]! && matchSegmentGlob(pSeg, pathSegs[j - 1]!)) {
        dp[i]![j] = true;
      }
    }
  }

  return dp[m]![n]!;
}

export function parseIgnorePattern(rawPattern: string, baseDir = ""): IgnoreRule | null {
  const parsed = unescapeGitignoreLine(rawPattern);
  if (parsed.isComment) return null;

  let body = parsed.text;
  let anchored = false;
  if (body.startsWith("/")) {
    anchored = true;
    body = body.slice(1);
  } else if (body.includes("/")) {
    anchored = true;
  }

  const segments = body.split("/").filter((s) => s.length > 0);
  if (segments.length === 0) return null;

  return {
    baseDir,
    negated: parsed.negated,
    dirOnly: parsed.hadTrailingSlash,
    anchored,
    segments,
  };
}

export function parseIgnoreFile(content: string, baseDir = ""): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  const lines = content.split("\n");
  for (const line of lines) {
    const rule = parseIgnorePattern(line, baseDir);
    if (rule) {
      rules.push(rule);
    }
  }
  return rules;
}

export function matchesIgnoreRule(rule: IgnoreRule, relativePath: string, isDirectory: boolean): boolean {
  let scopedPath = relativePath;
  if (rule.baseDir !== "") {
    if (relativePath === rule.baseDir) {
      return false;
    }
    const prefix = rule.baseDir + "/";
    if (!relativePath.startsWith(prefix)) {
      return false;
    }
    scopedPath = relativePath.slice(prefix.length);
  }

  const pathSegs = scopedPath.split("/").filter(Boolean);
  if (pathSegs.length === 0) return false;

  if (rule.dirOnly && !isDirectory) {
    // A directory-only rule also excludes files inside a matched ancestor directory,
    // which is checked during traversal when deciding whether to enter the directory.
    // For direct file check, check if any strict prefix directory matches the dirOnly rule.
    for (let prefixLen = 1; prefixLen < pathSegs.length; prefixLen++) {
      if (matchSegmentRule(rule, pathSegs.slice(0, prefixLen))) {
        return true;
      }
    }
    return false;
  }

  return matchSegmentRule(rule, pathSegs);
}

function matchSegmentRule(rule: IgnoreRule, pathSegs: readonly string[]): boolean {
  if (!rule.anchored && rule.segments.length === 1) {
    const pat = rule.segments[0]!;
    if (pat === "**") return true;
    const base = pathSegs[pathSegs.length - 1]!;
    return matchSegmentGlob(pat, base);
  }

  if (matchPathSegments(rule.segments, pathSegs)) {
    return true;
  }

  // In glob/gitignore semantics, ignoring a directory pattern like `coverage` or `coverage/**`
  // or `dist` matches the directory and everything beneath it.
  if (rule.segments[rule.segments.length - 1] !== "**") {
    for (let prefixLen = 1; prefixLen < pathSegs.length; prefixLen++) {
      if (matchPathSegments(rule.segments, pathSegs.slice(0, prefixLen))) {
        return true;
      }
    }
  }

  return false;
}

export function isIgnoredByRules(
  rules: readonly IgnoreRule[],
  relativePath: string,
  isDirectory: boolean
): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (matchesIgnoreRule(rule, relativePath, isDirectory)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

/**
 * Simple standalone glob match for CLI `--ignore` and config `ignore` patterns.
 */
export function matchGlob(pattern: string, relativePath: string, isDirectory = false): boolean {
  const rule = parseIgnorePattern(pattern, "");
  if (!rule) return false;
  return matchesIgnoreRule(rule, relativePath, isDirectory);
}

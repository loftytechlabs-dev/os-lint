export interface ShellEnvAssignment {
  name: string;
  value: string;
  raw: string;
  offset: number;
  length: number;
}

export interface ShellWord {
  value: string;
  raw: string;
  offset: number;
  length: number;
  quoted: "none" | "single" | "double" | "mixed";
}

export interface ShellRedirection {
  operator: string;
  target: string;
  offset: number;
  length: number;
}

export interface ShellExpansion {
  kind: "command-sub" | "backtick" | "braced-var" | "var" | "tilde" | "arithmetic";
  raw: string;
  name?: string;
  offset: number;
  length: number;
  insideDoubleQuotes: boolean;
}

export interface ShellCommand {
  envAssignments: readonly ShellEnvAssignment[];
  commandWord: ShellWord | null;
  args: readonly ShellWord[];
  redirections: readonly ShellRedirection[];
  expansions: readonly ShellExpansion[];
  separatorBefore: string | null;
  startOffset: number;
  endOffset: number;
}

export interface ParsedShellScript {
  commands: readonly ShellCommand[];
  expansions: readonly ShellExpansion[];
  hasSubshellGrouping: boolean;
  subshellGroupingOffsets: readonly number[];
}

type RawToken =
  | {
      kind: "word";
      value: string;
      raw: string;
      offset: number;
      length: number;
      quoted: "none" | "single" | "double" | "mixed";
      expansions: ShellExpansion[];
    }
  | {
      kind: "operator";
      value: string;
      offset: number;
      length: number;
    };

const REDIRECT_OPS = new Set([">", ">>", "<", "<<", "<<<", "2>", "2>>", "&>", "&>>", "1>", "1>>", "2>&1", "1>&2"]);
const COMMAND_SEPARATORS = new Set(["&&", "||", ";", "|", "&", "\n"]);
const ENV_ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;

function isWordBoundaryChar(ch: string | undefined): boolean {
  if (ch === undefined) return true;
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === ";" ||
    ch === "&" ||
    ch === "|" ||
    ch === "<" ||
    ch === ">" ||
    ch === "(" ||
    ch === ")"
  );
}

function scanCommandSubstitutionEnd(input: string, openParenIdx: number): number {
  let depth = 1;
  let i = openParenIdx + 1;
  let quote: "'" | '"' | null = null;
  while (i < input.length) {
    const ch = input[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      i++;
      continue;
    }
    if (ch === "\\" && i + 1 < input.length) {
      i += 2;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return input.length - 1;
}

function scanBacktickEnd(input: string, openIdx: number): number {
  let i = openIdx + 1;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === "\\" && i + 1 < input.length) {
      i += 2;
      continue;
    }
    if (ch === "`") return i;
    i++;
  }
  return input.length - 1;
}

function tokenizeShell(input: string): RawToken[] {
  const tokens: RawToken[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    // Whitespace (except newline which acts as command separator)
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }

    if (ch === "\n") {
      tokens.push({ kind: "operator", value: "\n", offset: i, length: 1 });
      i++;
      continue;
    }

    // Comment at token start
    if (ch === "#") {
      while (i < input.length && input[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Multi-char operators
    const three = input.slice(i, i + 4);
    if (three === "2>&1" || three === "1>&2") {
      tokens.push({ kind: "operator", value: three, offset: i, length: 4 });
      i += 4;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (
      two === "&&" ||
      two === "||" ||
      two === ">>" ||
      two === "<<" ||
      two === "2>" ||
      two === "1>" ||
      two === "&>"
    ) {
      // Check for 2>> / 1>> / &>> / <<<
      if ((two === "2>" || two === "1>" || two === "&>" || two === "<<") && input[i + 2] === input[i + 1]) {
        const op3 = input.slice(i, i + 3);
        tokens.push({ kind: "operator", value: op3, offset: i, length: 3 });
        i += 3;
      } else {
        tokens.push({ kind: "operator", value: two, offset: i, length: 2 });
        i += 2;
      }
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "&" || ch === ">" || ch === "<" || ch === "(" || ch === ")") {
      tokens.push({ kind: "operator", value: ch, offset: i, length: 1 });
      i++;
      continue;
    }

    // Word token (may combine unquoted, single-quoted, double-quoted segments)
    const startOffset = i;
    let value = "";
    let seenSingle = false;
    let seenDouble = false;
    let seenUnquoted = false;
    const expansions: ShellExpansion[] = [];

    while (i < input.length && !isWordBoundaryChar(input[i])) {
      const c = input[i]!;
      if (c === "'") {
        seenSingle = true;
        i++;
        while (i < input.length && input[i] !== "'") {
          value += input[i]!;
          i++;
        }
        if (i < input.length && input[i] === "'") {
          i++;
        }
      } else if (c === '"') {
        seenDouble = true;
        i++;
        while (i < input.length && input[i] !== '"') {
          const dc = input[i]!;
          if (dc === "\\" && i + 1 < input.length) {
            const next = input[i + 1]!;
            if (next === '"' || next === "\\" || next === "$" || next === "`") {
              value += next;
              i += 2;
              continue;
            }
          }
          if (dc === "$") {
            const exp = parseDollarExpansion(input, i, true);
            if (exp) {
              expansions.push(exp.expansion);
              value += exp.expansion.raw;
              i = exp.nextIndex;
              continue;
            }
          }
          if (dc === "`") {
            const end = scanBacktickEnd(input, i);
            const rawSub = input.slice(i, end + 1);
            expansions.push({
              kind: "backtick",
              raw: rawSub,
              offset: i,
              length: rawSub.length,
              insideDoubleQuotes: true,
            });
            value += rawSub;
            i = end + 1;
            continue;
          }
          value += dc;
          i++;
        }
        if (i < input.length && input[i] === '"') {
          i++;
        }
      } else if (c === "\\" && i + 1 < input.length) {
        seenUnquoted = true;
        value += input[i + 1]!;
        i += 2;
      } else if (c === "$") {
        seenUnquoted = true;
        const exp = parseDollarExpansion(input, i, false);
        if (exp) {
          expansions.push(exp.expansion);
          value += exp.expansion.raw;
          i = exp.nextIndex;
        } else {
          value += c;
          i++;
        }
      } else if (c === "`") {
        seenUnquoted = true;
        const end = scanBacktickEnd(input, i);
        const rawSub = input.slice(i, end + 1);
        expansions.push({
          kind: "backtick",
          raw: rawSub,
          offset: i,
          length: rawSub.length,
          insideDoubleQuotes: false,
        });
        value += rawSub;
        i = end + 1;
      } else {
        seenUnquoted = true;
        if (c === "~" && i === startOffset && (input[i + 1] === "/" || isWordBoundaryChar(input[i + 1]))) {
          expansions.push({
            kind: "tilde",
            raw: "~",
            offset: i,
            length: 1,
            insideDoubleQuotes: false,
          });
        }
        value += c;
        i++;
      }
    }

    let quoted: "none" | "single" | "double" | "mixed" = "none";
    if (seenSingle && !seenDouble && !seenUnquoted) quoted = "single";
    else if (seenDouble && !seenSingle && !seenUnquoted) quoted = "double";
    else if (seenSingle || seenDouble) quoted = "mixed";

    tokens.push({
      kind: "word",
      value,
      raw: input.slice(startOffset, i),
      offset: startOffset,
      length: i - startOffset,
      quoted,
      expansions,
    });
  }

  return tokens;
}

function parseDollarExpansion(
  input: string,
  dollarIdx: number,
  insideDoubleQuotes: boolean
): { expansion: ShellExpansion; nextIndex: number } | null {
  const next = input[dollarIdx + 1];
  if (next === undefined) return null;

  // $(( ... )) arithmetic expansion
  if (next === "(" && input[dollarIdx + 2] === "(") {
    let i = dollarIdx + 3;
    while (i + 1 < input.length && !(input[i] === ")" && input[i + 1] === ")")) {
      i++;
    }
    const end = i + 1 < input.length ? i + 2 : input.length;
    const raw = input.slice(dollarIdx, end);
    return {
      expansion: {
        kind: "arithmetic",
        raw,
        offset: dollarIdx,
        length: raw.length,
        insideDoubleQuotes,
      },
      nextIndex: end,
    };
  }

  // $( ... ) command substitution
  if (next === "(") {
    const end = scanCommandSubstitutionEnd(input, dollarIdx + 1);
    const raw = input.slice(dollarIdx, end + 1);
    return {
      expansion: {
        kind: "command-sub",
        raw,
        offset: dollarIdx,
        length: raw.length,
        insideDoubleQuotes,
      },
      nextIndex: end + 1,
    };
  }

  // ${VAR...} braced variable expansion
  if (next === "{") {
    let i = dollarIdx + 2;
    let depth = 1;
    while (i < input.length && depth > 0) {
      if (input[i] === "\\" && i + 1 < input.length) {
        i += 2;
        continue;
      }
      if (input[i] === "{") depth++;
      else if (input[i] === "}") depth--;
      i++;
    }
    const raw = input.slice(dollarIdx, i);
    const inner = raw.slice(2, raw.endsWith("}") ? -1 : undefined);
    const nameMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(inner);
    return {
      expansion: {
        kind: "braced-var",
        raw,
        ...(nameMatch ? { name: nameMatch[0] } : {}),
        offset: dollarIdx,
        length: raw.length,
        insideDoubleQuotes,
      },
      nextIndex: i,
    };
  }

  // $VAR or special $@ $? $! $# $* $- $$ $0-$9
  if (/^[A-Za-z_][A-Za-z0-9_]*/.test(input.slice(dollarIdx + 1))) {
    const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(input.slice(dollarIdx + 1))!;
    const raw = "$" + match[0];
    return {
      expansion: {
        kind: "var",
        raw,
        name: match[0],
        offset: dollarIdx,
        length: raw.length,
        insideDoubleQuotes,
      },
      nextIndex: dollarIdx + raw.length,
    };
  }

  if (/^[@?*#$!0-9-]/.test(next)) {
    const raw = "$" + next;
    return {
      expansion: {
        kind: "var",
        raw,
        name: next,
        offset: dollarIdx,
        length: 2,
        insideDoubleQuotes,
      },
      nextIndex: dollarIdx + 2,
    };
  }

  return null;
}

export function parseShellScript(script: string): ParsedShellScript {
  const tokens = tokenizeShell(script);
  const commands: ShellCommand[] = [];
  const allExpansions: ShellExpansion[] = [];
  const subshellGroupingOffsets: number[] = [];

  let i = 0;
  let separatorBefore: string | null = null;

  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (tok.kind === "operator") {
      if (tok.value === "(") {
        subshellGroupingOffsets.push(tok.offset);
      }
      if (COMMAND_SEPARATORS.has(tok.value) || tok.value === "(" || tok.value === ")") {
        separatorBefore = tok.value;
      }
      i++;
      continue;
    }

    const envAssignments: ShellEnvAssignment[] = [];
    let commandWord: ShellWord | null = null;
    const args: ShellWord[] = [];
    const redirections: ShellRedirection[] = [];
    const cmdExpansions: ShellExpansion[] = [];
    const cmdStart = tok.offset;
    let cmdEnd = tok.offset + tok.length;

    while (i < tokens.length) {
      const cur = tokens[i]!;
      if (cur.kind === "operator") {
        if (cur.value === "(") {
          subshellGroupingOffsets.push(cur.offset);
        }
        if (COMMAND_SEPARATORS.has(cur.value) || cur.value === ")" || cur.value === "(") {
          break;
        }
        if (cur.value === "2>&1" || cur.value === "1>&2") {
          redirections.push({
            operator: cur.value,
            target: "",
            offset: cur.offset,
            length: cur.length,
          });
          cmdEnd = cur.offset + cur.length;
          i++;
          continue;
        }
        if (REDIRECT_OPS.has(cur.value)) {
          const nextTok = tokens[i + 1];
          if (nextTok && nextTok.kind === "word") {
            redirections.push({
              operator: cur.value,
              target: nextTok.value,
              offset: cur.offset,
              length: nextTok.offset + nextTok.length - cur.offset,
            });
            cmdExpansions.push(...nextTok.expansions);
            allExpansions.push(...nextTok.expansions);
            cmdEnd = nextTok.offset + nextTok.length;
            i += 2;
            continue;
          } else {
            redirections.push({
              operator: cur.value,
              target: "",
              offset: cur.offset,
              length: cur.length,
            });
            cmdEnd = cur.offset + cur.length;
            i++;
            continue;
          }
        }
        i++;
        continue;
      }

      cmdExpansions.push(...cur.expansions);
      allExpansions.push(...cur.expansions);
      cmdEnd = cur.offset + cur.length;

      // Before command word is chosen, unquoted NAME=... (including NAME="val with spaces")
      // is an inline env assignment. Quoted "NAME=val" starts with a quote in cur.raw, so it won't match.
      if (commandWord === null) {
        const envMatch = ENV_ASSIGN_RE.exec(cur.raw);
        if (envMatch) {
          envAssignments.push({
            name: envMatch[1]!,
            value: envMatch[2]!,
            raw: cur.raw,
            offset: cur.offset,
            length: cur.length,
          });
          i++;
          continue;
        }
      }

      const word: ShellWord = {
        value: cur.value,
        raw: cur.raw,
        offset: cur.offset,
        length: cur.length,
        quoted: cur.quoted,
      };

      if (commandWord === null) {
        commandWord = word;
      } else {
        args.push(word);
      }
      i++;
    }

    commands.push({
      envAssignments,
      commandWord,
      args,
      redirections,
      expansions: cmdExpansions,
      separatorBefore,
      startOffset: cmdStart,
      endOffset: cmdEnd,
    });
  }

  return {
    commands,
    expansions: allExpansions,
    hasSubshellGrouping: subshellGroupingOffsets.length > 0,
    subshellGroupingOffsets,
  };
}

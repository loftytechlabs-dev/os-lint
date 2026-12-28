import type { LineIndex, PackageJsonRecord, SourceLocation } from "../types.js";
import { offsetToLocation } from "../utils/paths.js";

export interface ScriptEntry {
  name: string;
  value: string;
  /** Raw JSON string literal contents (between quotes) */
  rawValueSlice: string;
  /** Character offset in package.json right after the opening quote of the script value */
  valueContentStartOffset: number;
  /** Character offset in package.json of the script key */
  keyOffset: number;
  /** Maps an index within the decoded `value` string to a character offset in `package.json` */
  mapDecodedOffset(decodedOffset: number): number;
  locationAt(decodedOffset: number): SourceLocation;
}

export interface PackageJsonFieldLocation {
  keyOffset: number;
  valueOffset: number;
}

export interface ParsedPackageJsonDetails {
  scripts: readonly ScriptEntry[];
  scriptShell?: string;
  dependencyOffsets: ReadonlyMap<string, PackageJsonFieldLocation>;
  osFieldOffset?: PackageJsonFieldLocation;
  cpuFieldOffset?: PackageJsonFieldLocation;
}

interface JsonStringToken {
  decoded: string;
  /** Offset of opening quote `"` */
  startOffset: number;
  /** Offset right after closing quote `"` */
  endOffset: number;
  /** Maps decoded char index -> raw file offset */
  decodedToRawOffsets: readonly number[];
}

function readJsonString(raw: string, startQuoteOffset: number): JsonStringToken | null {
  let i = startQuoteOffset + 1;
  let decoded = "";
  const map: number[] = [];

  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch === '"') {
      return {
        decoded,
        startOffset: startQuoteOffset,
        endOffset: i + 1,
        decodedToRawOffsets: map,
      };
    }
    if (ch === "\\") {
      if (i + 1 >= raw.length) return null;
      const esc = raw[i + 1]!;
      const rawStart = i;
      if (esc === '"' || esc === "\\" || esc === "/") {
        decoded += esc;
        map.push(rawStart);
        i += 2;
      } else if (esc === "b") {
        decoded += "\b";
        map.push(rawStart);
        i += 2;
      } else if (esc === "f") {
        decoded += "\f";
        map.push(rawStart);
        i += 2;
      } else if (esc === "n") {
        decoded += "\n";
        map.push(rawStart);
        i += 2;
      } else if (esc === "r") {
        decoded += "\r";
        map.push(rawStart);
        i += 2;
      } else if (esc === "t") {
        decoded += "\t";
        map.push(rawStart);
        i += 2;
      } else if (esc === "u") {
        const hex = raw.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
        decoded += String.fromCharCode(parseInt(hex, 16));
        map.push(rawStart);
        i += 6;
      } else {
        decoded += esc;
        map.push(rawStart);
        i += 2;
      }
    } else {
      decoded += ch;
      map.push(i);
      i++;
    }
  }
  return null;
}

function skipWhitespace(raw: string, i: number): number {
  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
    } else {
      break;
    }
  }
  return i;
}

function skipJsonValue(raw: string, start: number): number {
  let i = skipWhitespace(raw, start);
  if (i >= raw.length) return i;
  const ch = raw[i]!;
  if (ch === '"') {
    const str = readJsonString(raw, i);
    return str ? str.endOffset : raw.length;
  }
  if (ch === "{" || ch === "[") {
    let depth = 0;
    while (i < raw.length) {
      const c = raw[i]!;
      if (c === '"') {
        const str = readJsonString(raw, i);
        i = str ? str.endOffset : raw.length;
        continue;
      }
      if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
    return raw.length;
  }
  while (i < raw.length) {
    const c = raw[i]!;
    if (c === "," || c === "}" || c === "]" || c === " " || c === "\t" || c === "\n" || c === "\r") {
      return i;
    }
    i++;
  }
  return i;
}

function parseStringObjectSection(
  raw: string,
  objStart: number,
  onPair: (key: JsonStringToken, valToken: JsonStringToken | null, valStart: number) => void
): number {
  let i = skipWhitespace(raw, objStart);
  if (raw[i] !== "{") return skipJsonValue(raw, i);
  i++;
  while (i < raw.length) {
    i = skipWhitespace(raw, i);
    if (raw[i] === "}") return i + 1;
    if (raw[i] === ",") {
      i++;
      continue;
    }
    if (raw[i] !== '"') {
      return skipJsonValue(raw, objStart);
    }
    const keyTok = readJsonString(raw, i);
    if (!keyTok) return raw.length;
    i = skipWhitespace(raw, keyTok.endOffset);
    if (raw[i] !== ":") return raw.length;
    i = skipWhitespace(raw, i + 1);
    const valStart = i;
    if (raw[i] === '"') {
      const valTok = readJsonString(raw, i);
      onPair(keyTok, valTok, valStart);
      i = valTok ? valTok.endOffset : raw.length;
    } else {
      onPair(keyTok, null, valStart);
      i = skipJsonValue(raw, i);
    }
  }
  return i;
}

export function parsePackageJsonDetails(record: PackageJsonRecord): ParsedPackageJsonDetails {
  const scripts: ScriptEntry[] = [];
  const dependencyOffsets = new Map<string, PackageJsonFieldLocation>();
  let scriptShell: string | undefined;
  let osFieldOffset: PackageJsonFieldLocation | undefined;
  let cpuFieldOffset: PackageJsonFieldLocation | undefined;

  if (!record.parsed) {
    return { scripts, dependencyOffsets };
  }

  const raw = record.raw;
  const lineIndex: LineIndex = record.lineIndex;
  let i = skipWhitespace(raw, 0);
  if (raw[i] !== "{") {
    return { scripts, dependencyOffsets };
  }
  i++;

  while (i < raw.length) {
    i = skipWhitespace(raw, i);
    if (raw[i] === "}") break;
    if (raw[i] === ",") {
      i++;
      continue;
    }
    if (raw[i] !== '"') break;
    const topKey = readJsonString(raw, i);
    if (!topKey) break;
    i = skipWhitespace(raw, topKey.endOffset);
    if (raw[i] !== ":") break;
    i = skipWhitespace(raw, i + 1);

    if (topKey.decoded === "scripts" && raw[i] === "{") {
      i = parseStringObjectSection(raw, i, (keyTok, valTok) => {
        if (!valTok) return;
        const mapDecodedOffset = (decodedOffset: number): number => {
          if (valTok.decodedToRawOffsets.length === 0) {
            return valTok.startOffset + 1;
          }
          const clamped = Math.max(0, Math.min(decodedOffset, valTok.decodedToRawOffsets.length - 1));
          return valTok.decodedToRawOffsets[clamped] ?? valTok.startOffset + 1;
        };
        scripts.push({
          name: keyTok.decoded,
          value: valTok.decoded,
          rawValueSlice: raw.slice(valTok.startOffset + 1, valTok.endOffset - 1),
          valueContentStartOffset: valTok.startOffset + 1,
          keyOffset: keyTok.startOffset,
          mapDecodedOffset,
          locationAt(decodedOffset: number): SourceLocation {
            return offsetToLocation(lineIndex, mapDecodedOffset(decodedOffset));
          },
        });
      });
    } else if (
      (topKey.decoded === "dependencies" ||
        topKey.decoded === "devDependencies" ||
        topKey.decoded === "optionalDependencies" ||
        topKey.decoded === "peerDependencies") &&
      raw[i] === "{"
    ) {
      i = parseStringObjectSection(raw, i, (depKey, _valTok, valStart) => {
        const mapKey = `${topKey.decoded}:${depKey.decoded}`;
        dependencyOffsets.set(mapKey, {
          keyOffset: depKey.startOffset,
          valueOffset: valStart,
        });
      });
    } else if (topKey.decoded === "config" && raw[i] === "{") {
      i = parseStringObjectSection(raw, i, (cfgKey, valTok) => {
        if (cfgKey.decoded === "script-shell" && valTok) {
          scriptShell = valTok.decoded;
        }
      });
    } else if (topKey.decoded === "os") {
      osFieldOffset = { keyOffset: topKey.startOffset, valueOffset: i };
      i = skipJsonValue(raw, i);
    } else if (topKey.decoded === "cpu") {
      cpuFieldOffset = { keyOffset: topKey.startOffset, valueOffset: i };
      i = skipJsonValue(raw, i);
    } else {
      i = skipJsonValue(raw, i);
    }
  }

  return {
    scripts,
    ...(scriptShell !== undefined ? { scriptShell } : {}),
    dependencyOffsets,
    ...(osFieldOffset !== undefined ? { osFieldOffset } : {}),
    ...(cpuFieldOffset !== undefined ? { cpuFieldOffset } : {}),
  };
}

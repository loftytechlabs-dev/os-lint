export interface ColorPalette {
  enabled: boolean;
  unicode: boolean;
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  yellow(text: string): string;
  green(text: string): string;
  cyan(text: string): string;
  gray(text: string): string;
}

export function shouldUseColors(stream: NodeJS.WriteStream = process.stdout): boolean {
  if ("NO_COLOR" in process.env && process.env["NO_COLOR"] !== "") {
    return false;
  }
  if (process.env["FORCE_COLOR"] === "0") {
    return false;
  }
  if (process.env["FORCE_COLOR"] !== undefined && process.env["FORCE_COLOR"] !== "") {
    return true;
  }
  if (process.env["TERM"] === "dumb") {
    return false;
  }
  return Boolean(stream.isTTY);
}

export function supportsUnicode(): boolean {
  if (process.platform === "win32") {
    return Boolean(
      process.env["WT_SESSION"] ||
        process.env["TERM_PROGRAM"] === "vscode" ||
        process.env["CI"]
    );
  }
  const lang = (process.env["LC_ALL"] || process.env["LC_CTYPE"] || process.env["LANG"] || "").toLowerCase();
  if (lang === "c" || lang === "posix") return false;
  return true;
}

export function createPalette(useColor = shouldUseColors(), useUnicode = supportsUnicode()): ColorPalette {
  const wrap = (code: string, reset: string) => (text: string): string =>
    useColor ? `\x1b[${code}m${text}\x1b[${reset}m` : text;

  return {
    enabled: useColor,
    unicode: useUnicode,
    bold: wrap("1", "22"),
    dim: wrap("2", "22"),
    red: wrap("31", "39"),
    yellow: wrap("33", "39"),
    green: wrap("32", "39"),
    cyan: wrap("36", "39"),
    gray: wrap("90", "39"),
  };
}

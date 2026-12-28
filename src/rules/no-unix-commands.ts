import { parsePackageJsonDetails } from "../parsers/package-json.js";
import { parseShellScript, type ShellCommand } from "../parsers/shell.js";
import type { Rule } from "../types.js";
import { basenamePosix } from "../utils/paths.js";

interface UnixCommandAdvice {
  reason: string;
  suggestion: string;
}

const UNCONDITIONAL_UNIX_COMMANDS: Readonly<Record<string, UnixCommandAdvice>> = {
  rm: {
    reason: "`rm` is a POSIX utility and is not available in the default Windows cmd.exe shell.",
    suggestion: "Use `rimraf` or Node.js `fs.rmSync(target, { recursive: true, force: true })`.",
  },
  cp: {
    reason: "`cp` is a POSIX utility and is not available in the default Windows cmd.exe shell.",
    suggestion: "Use `cpy-cli` or Node.js `fs.cpSync(src, dest, { recursive: true })`.",
  },
  mv: {
    reason: "`mv` is a POSIX utility and is not available in the default Windows cmd.exe shell.",
    suggestion: "Use Node.js `fs.renameSync(oldPath, newPath)`.",
  },
  touch: {
    reason: "`touch` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Use a Node.js script with `fs.closeSync(fs.openSync(file, 'a'))` or `touch-cli`.",
  },
  export: {
    reason: "`export` is a POSIX shell builtin and fails in Windows cmd.exe.",
    suggestion: "Use `cross-env` or set `process.env` in a Node.js script.",
  },
  cat: {
    reason: "`cat` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Use Node.js `fs.readFileSync()` or a cross-platform script.",
  },
  chmod: {
    reason: "`chmod` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Use a conditional Node.js script (`if (process.platform !== 'win32') fs.chmodSync(...)`).",
  },
  chown: {
    reason: "`chown` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Guard ownership changes to Unix platforms inside a Node.js script.",
  },
  ln: {
    reason: "`ln` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Use Node.js `fs.symlinkSync()` (note: Windows symlink creation may require Developer Mode or elevated privileges).",
  },
  sed: {
    reason: "`sed` is a POSIX stream editor and is not installed by default on Windows.",
    suggestion: "Perform text replacement in a Node.js script using `fs.readFileSync`/`fs.writeFileSync`.",
  },
  awk: {
    reason: "`awk` is a POSIX utility and is not installed by default on Windows.",
    suggestion: "Replace text processing with a Node.js script.",
  },
  grep: {
    reason: "`grep` is a POSIX utility and is not installed by default on Windows.",
    suggestion: "Use a Node.js script or a cross-platform tool like ripgrep if bundled.",
  },
  which: {
    reason: "`which` is a POSIX command and is not available in Windows cmd.exe.",
    suggestion: "Use the `which` npm package or resolve executables in Node.js.",
  },
  xargs: {
    reason: "`xargs` is a POSIX utility and is not available on Windows cmd.exe.",
    suggestion: "Replace the pipeline with a Node.js script.",
  },
  head: {
    reason: "`head` is a POSIX utility and is not available on Windows cmd.exe.",
    suggestion: "Use a Node.js script to slice file lines.",
  },
  tail: {
    reason: "`tail` is a POSIX utility and is not available on Windows cmd.exe.",
    suggestion: "Use a Node.js script to read trailing lines.",
  },
  uname: {
    reason: "`uname` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Use Node.js `os.platform()` / `os.arch()`.",
  },
  pwd: {
    reason: "`pwd` is a POSIX command and is not available in Windows cmd.exe.",
    suggestion: "Use Node.js `process.cwd()`.",
  },
  env: {
    reason: "`env` is a POSIX utility and is not available in Windows cmd.exe.",
    suggestion: "Use `cross-env` or Node.js `process.env`.",
  },
  source: {
    reason: "`source` is a POSIX shell builtin and fails in Windows cmd.exe.",
    suggestion: "Load environment files via Node.js (`--env-file` in Node 20.6+ or `dotenv`).",
  },
};

function getCommandBaseName(rawCommand: string): string {
  const normalized = rawCommand.replace(/\\/g, "/");
  return basenamePosix(normalized).toLowerCase();
}

function checkConditionalUnixCommand(cmd: ShellCommand): { name: string; advice: UnixCommandAdvice } | null {
  if (!cmd.commandWord) return null;
  const base = getCommandBaseName(cmd.commandWord.value);

  if (base === "mkdir") {
    const hasUnixFlag = cmd.args.some((a) => a.value.startsWith("-"));
    const hasForwardSlash = cmd.args.some((a) => !a.value.startsWith("-") && a.value.includes("/"));
    if (hasUnixFlag || hasForwardSlash) {
      return {
        name: "mkdir",
        advice: {
          reason:
            "`mkdir -p` and forward-slash paths fail in Windows cmd.exe (`-p` is created as a literal directory name).",
          suggestion:
            "Use Node.js `node -e \"require('fs').mkdirSync('dir', { recursive: true })\"` or `mkdirp`.",
        },
      };
    }
    return null;
  }

  if (base === "find") {
    const hasUnixFindFlag = cmd.args.some((a) =>
      /^-(name|iname|type|maxdepth|mindepth|exec|delete|print0|path|regex|mtime|size)$/.test(a.value)
    );
    if (hasUnixFindFlag) {
      return {
        name: "find",
        advice: {
          reason:
            "Unix `find` syntax conflicts with Windows `find.exe` (which searches text inside files).",
          suggestion: "Use Node.js `fs.globSync` / `fs.readdirSync({ recursive: true })`.",
        },
      };
    }
    return null;
  }

  return null;
}

export const noUnixCommandsRule: Rule = {
  meta: {
    id: "no-unix-commands",
    title: "Disallow Unix-only commands in npm scripts",
    category: "scripts",
    defaultSeverity: "error",
    platforms: ["windows"],
    description:
      "Detects non-portable POSIX commands (such as rm, cp, mv, mkdir -p, touch, chmod, sed, awk, grep) used as executables in package.json scripts.",
    rationale:
      "Unix coreutils and shell builtins do not exist in the default Windows cmd.exe shell, causing npm scripts to fail for Windows contributors and CI runners.",
    remediation:
      "Replace Unix commands with Node.js built-in filesystem APIs (`node -e ...` or a script file) or established cross-platform CLI utilities.",
    fixSafety: "review-required",
    mandatory: true,
  },
  run(context) {
    for (const pkg of context.index.packageJsons) {
      if (!pkg.parsed) continue;
      const details = parsePackageJsonDetails(pkg);
      for (const script of details.scripts) {
        const parsed = parseShellScript(script.value);
        for (const cmd of parsed.commands) {
          if (!cmd.commandWord) continue;

          const base = getCommandBaseName(cmd.commandWord.value);
          // Skip explicit Windows paths or .js/.mjs/.cjs/.cmd/.bat/.exe scripts
          if (/\.(js|mjs|cjs|ts|mts|cts|cmd|bat|exe)$/i.test(base)) {
            continue;
          }

          let advice = UNCONDITIONAL_UNIX_COMMANDS[base];
          let displayCmd = cmd.commandWord.raw;
          let reportOffset = cmd.commandWord.offset;

          // If command is `env` followed by assignments + real unix command, still report `env`
          if (!advice) {
            const conditional = checkConditionalUnixCommand(cmd);
            if (conditional) {
              advice = conditional.advice;
              displayCmd = [cmd.commandWord.raw, ...cmd.args.map((a) => a.raw)].join(" ");
              reportOffset = cmd.commandWord.offset;
            }
          } else {
            const argPreview = cmd.args.slice(0, 3).map((a) => a.raw).join(" ");
            displayCmd = argPreview ? `${cmd.commandWord.raw} ${argPreview}` : cmd.commandWord.raw;
          }

          if (!advice) continue;

          const loc = script.locationAt(reportOffset);
          context.report({
            platforms: ["windows"],
            file: pkg.relativePath,
            location: loc,
            expression: displayCmd,
            message: advice.reason,
            remediation: advice.suggestion,
            suggestion: advice.suggestion,
            fix: {
              description: `Replace Unix command \`${base}\` in script "${script.name}" with a cross-platform Node.js script or utility.`,
              safety: "review-required",
              location: loc,
            },
          });
        }
      }
    }
  },
};

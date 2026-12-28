import { chmodSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const cliPath = resolve(process.cwd(), "dist", "cli.js");
if (existsSync(cliPath) && process.platform !== "win32") {
  chmodSync(cliPath, 0o755);
}

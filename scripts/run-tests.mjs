import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function collectTests(dir) {
  const results = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTests(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".test.js")) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

const testRoot = resolve(process.cwd(), "build-test", "tests");
const testFiles = collectTests(testRoot);

if (testFiles.length === 0) {
  console.error("No compiled test files found under", testRoot);
  process.exit(1);
}

const withCoverage = process.argv.includes("--coverage");
const nodeArgs = [];
if (withCoverage) {
  nodeArgs.push("--experimental-test-coverage");
}
nodeArgs.push("--test", ...testFiles);

const res = spawnSync(process.execPath, nodeArgs, { stdio: "inherit" });
process.exit(res.status ?? 1);

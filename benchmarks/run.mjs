import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { scan } from "../dist/index.js";

const SIZES = [100, 1000, 10000, 50000];

function generateRepo(rootDir, fileCount) {
  writeFileSync(
    join(rootDir, "package.json"),
    JSON.stringify(
      {
        name: `bench-${fileCount}`,
        version: "1.0.0",
        scripts: {
          build: "cross-env NODE_ENV=production node scripts/build.js",
          test: "node --test",
        },
      },
      null,
      2
    )
  );

  const dirsCount = Math.max(1, Math.ceil(fileCount / 25));
  for (let d = 0; d < dirsCount; d++) {
    mkdirSync(join(rootDir, "src", `module_${d}`), { recursive: true });
  }

  // Generate realistic TypeScript modules with relative imports & comments
  for (let i = 0; i < fileCount - 1; i++) {
    const dirIdx = i % dirsCount;
    const filePath = join(rootDir, "src", `module_${dirIdx}`, `file_${i}.ts`);
    const importLine =
      i > 0 && dirIdx === (i - 1) % dirsCount
        ? `import { val_${i - 1} } from "./file_${i - 1}";\n`
        : "";
    const content = `${importLine}// Generated benchmark module ${i}\nexport const val_${i} = ${i};\nexport function fn_${i}(x: number): number {\n  return x + val_${i};\n}\n`;
    writeFileSync(filePath, content, "utf8");
  }
}

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function main() {
  console.log("os-lint Reproducible Benchmark Suite");
  console.log(`OS: ${process.platform} (${process.arch}) | Node: ${process.version} | CPUs: ${cpus().length}`);
  console.log("");

  const results = [];

  for (const count of SIZES) {
    const repoDir = mkdtempSync(join(tmpdir(), `os-lint-bench-${count}-`));
    try {
      generateRepo(repoDir, count);

      if (global.gc) global.gc();
      const memBefore = process.memoryUsage();
      const t0 = performance.now();
      const res = await scan({ cwd: repoDir, includeRuleTimings: true });
      const totalMs = performance.now() - t0;
      const memAfter = process.memoryUsage();

      const filesPerSec = Math.round((res.summary.filesScanned / Math.max(totalMs, 0.1)) * 1000);
      results.push({
        targetFiles: count,
        filesScanned: res.summary.filesScanned,
        totalMs: Number(totalMs.toFixed(1)),
        traversalMs: res.summary.traversalDurationMs,
        rulesMs: res.summary.ruleExecutionDurationMs,
        filesPerSec,
        rssAfter: formatMb(memAfter.rss),
        heapDelta: formatMb(Math.max(0, memAfter.heapUsed - memBefore.heapUsed)),
      });

      console.log(
        `[${String(count).padStart(5)} files] scanned=${res.summary.filesScanned} total=${totalMs.toFixed(1)}ms ` +
          `(traversal=${res.summary.traversalDurationMs}ms, rules=${res.summary.ruleExecutionDurationMs}ms) ` +
          `throughput=${filesPerSec} files/s rss=${formatMb(memAfter.rss)}`
      );
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  }

  console.log("\nJSON Summary:");
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

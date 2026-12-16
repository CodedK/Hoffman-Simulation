import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";

const DIST_DIR = join(process.cwd(), "dist");
const DIST_ASSETS = join(DIST_DIR, "assets");
const MAX_INITIAL_GZIP_KB = 180;

const indexHtml = readFileSync(join(DIST_DIR, "index.html"), "utf-8");
const initialReferenced = new Set();
for (const match of indexHtml.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)) {
  if (match[1]) initialReferenced.add(match[1]);
}

const files = readdirSync(DIST_ASSETS).filter((f) => {
  const ext = extname(f);
  return ext === ".js" || ext === ".css";
});

let totalRaw = 0;
let totalGzip = 0;
let initialGzip = 0;

console.log("\nBundle Size Report (JS + CSS in dist/assets):");
for (const file of files.sort()) {
  const full = join(DIST_ASSETS, file);
  const buf = readFileSync(full);
  const raw = statSync(full).size;
  const gz = gzipSync(buf, { level: 9 }).length;
  const isInitial = initialReferenced.has(file);
  const isWorker = file.includes("worker");
  totalRaw += raw;
  totalGzip += gz;
  if (isInitial) {
    initialGzip += gz;
  }
  const tag = isInitial ? "initial" : isWorker ? "worker" : "lazy";
  console.log(
    `  ${file.padEnd(42)} ${(raw / 1024).toFixed(1).padStart(7)} KB raw | ${(gz / 1024).toFixed(1).padStart(6)} KB gzip (${tag})`,
  );
}

const initialKb = initialGzip / 1024;
console.log(
  `\nInitial entry JS+CSS gzip: ${initialKb.toFixed(1)} KB (budget: ${MAX_INITIAL_GZIP_KB} KB) | Total all chunks: ${(totalGzip / 1024).toFixed(1)} KB (${(totalRaw / 1024).toFixed(1)} KB raw)\n`,
);

if (initialKb > MAX_INITIAL_GZIP_KB) {
  console.error(
    `FAIL: Initial JS+CSS gzipped bundle (${initialKb.toFixed(1)} KB) exceeds ${MAX_INITIAL_GZIP_KB} KB budget.`,
  );
  process.exit(1);
}
console.log("PASS: Initial bundle size strictly within budget.");

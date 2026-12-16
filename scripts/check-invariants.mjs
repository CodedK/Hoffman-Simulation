import { spawnSync } from "node:child_process";
import { basename, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CORE_DIRS = ["src/engine/", "src/analysis/", "src/compute/"];
export const CORE_FILES = new Set([
  "payoff.ts",
  "simulation.ts",
  "environment.ts",
  "prng.ts",
  "config.ts",
  "snapshot.ts",
  "fingerprint.ts",
  "explanation.ts",
  "statsMath.ts",
  "statistics.ts",
  "scenarios.ts",
  "webgpuEngine.ts",
  "shaders.ts",
]);

export function shouldCheckInvariants(filePath) {
  if (!filePath) return false;
  const path = normalize(filePath).replace(/\\/g, "/");
  if (CORE_FILES.has(basename(path))) return true;
  return CORE_DIRS.some((dir) => `/${path}`.includes(`/${dir}`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const paths = process.argv.slice(2);
  if (!paths.length || paths.some(shouldCheckInvariants)) {
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error("Run this with npm run check:changes -- [paths]");
    const child = spawnSync(process.execPath, [npm, "run", "test:invariants"], {
      stdio: "inherit",
    });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } else {
    console.log("No changes to the simulation, analysis or compute modules.");
  }
}

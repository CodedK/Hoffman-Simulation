import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_CONFIG, cloneConfig, validateConfig } from "@/engine/config";
import { buildGoodLut, getGoodBands, isGood, truthBinIndex, worldPayoff } from "@/engine/payoff";
import { describe, expect, it } from "vitest";

describe("Config validation & payoff invariants", () => {
  it("accepts default config and legacy Python config.json byte-for-byte", () => {
    const validatedDefault = validateConfig(DEFAULT_CONFIG);
    expect(validatedDefault.grid_size).toBe(20);
    expect(validatedDefault.perception.truth_bins).toBe(8);
    expect(validatedDefault.payoff.good_bands).toEqual([
      [48, 80],
      [176, 208],
    ]);

    const legacyRaw = JSON.parse(
      readFileSync(resolve(process.cwd(), "tests/fixtures/legacy-python-config.json"), "utf-8"),
    ) as unknown;
    const validatedLegacy = validateConfig(legacyRaw);
    expect(validatedLegacy.grid_size).toBe(20);
    expect(validatedLegacy.num_agents).toBe(60);
    expect(validatedLegacy.max_agents).toBe(120);
    expect(validatedLegacy.seed).toBeNull();
    expect(validatedLegacy.initial_agent_types).toEqual(["truth", "ui", "evolving_ui"]);
  });

  it("rejects invalid boundary inputs cleanly", () => {
    expect(() => validateConfig(null)).toThrow(/JSON object/i);
    expect(() => validateConfig({ ...DEFAULT_CONFIG, grid_size: 0 })).toThrow(/grid_size/);
    expect(() => validateConfig({ ...DEFAULT_CONFIG, num_agents: 200, max_agents: 100 })).toThrow(
      /max_agents/,
    );
    expect(() => validateConfig({ ...DEFAULT_CONFIG, mutation_rate: 1.5 })).toThrow(
      /mutation_rate/,
    );
    expect(() => validateConfig({ ...DEFAULT_CONFIG, initial_agent_types: ["bogus"] })).toThrow(
      /Unknown agent type/,
    );
    expect(() =>
      validateConfig({
        ...DEFAULT_CONFIG,
        perception: { ...DEFAULT_CONFIG.perception, truth_bins: 1 },
      }),
    ).toThrow(/truth_bins/);
    expect(() =>
      validateConfig({
        ...DEFAULT_CONFIG,
        payoff: { ...DEFAULT_CONFIG.payoff, good_bands: [[100, 50]] },
      }),
    ).toThrow(/Invalid good band/);
    expect(() =>
      validateConfig({
        ...DEFAULT_CONFIG,
        payoff: { ...DEFAULT_CONFIG.payoff, good_bands: [] },
      }),
    ).toThrow(/at least one/);
    expect(() => validateConfig({ ...DEFAULT_CONFIG, seed: 3.14 })).toThrow(/seed/);
  });

  it("honors seed = 0 without treating it as null", () => {
    const cfg = validateConfig({ ...DEFAULT_CONFIG, seed: 0 });
    expect(cfg.seed).toBe(0);
  });

  it("computes non-monotone payoff, LUT, seasonal drift, and exact truth bin edges", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    expect(isGood(47, cfg)).toBe(false);
    expect(isGood(48, cfg)).toBe(true);
    expect(isGood(80, cfg)).toBe(true);
    expect(isGood(81, cfg)).toBe(false);
    expect(isGood(176, cfg)).toBe(true);
    expect(isGood(208, cfg)).toBe(true);
    expect(worldPayoff(64, cfg)).toBe(10);
    expect(worldPayoff(120, cfg)).toBe(-8);

    const lut = buildGoodLut(getGoodBands(cfg, 0));
    expect(lut[48]).toBe(1);
    expect(lut[120]).toBe(0);
    expect(lut[208]).toBe(1);

    // Exact Python integer floor formula (w * bins) // 256
    expect(truthBinIndex(0, 8)).toBe(0);
    expect(truthBinIndex(31, 8)).toBe(0);
    expect(truthBinIndex(32, 8)).toBe(1);
    expect(truthBinIndex(63, 8)).toBe(1);
    expect(truthBinIndex(64, 8)).toBe(2);
    expect(truthBinIndex(255, 8)).toBe(7);

    // Seasonal drift at quarter period shifts bands by +amplitude
    cfg.payoff.seasonal_drift_period = 400;
    cfg.payoff.seasonal_drift_amplitude = 20;
    expect(getGoodBands(cfg, 0)).toEqual([
      [48, 80],
      [176, 208],
    ]);
    expect(getGoodBands(cfg, 100)).toEqual([
      [68, 100],
      [196, 228],
    ]);
    expect(getGoodBands(cfg, 300)).toEqual([
      [28, 60],
      [156, 188],
    ]);
  });

  it("runs the invariant checks for changes to the engine, analysis and compute modules", async () => {
    const mod = (await import(resolve(process.cwd(), "scripts/check-invariants.mjs"))) as {
      CORE_FILES: Set<string>;
      CORE_DIRS: string[];
      shouldCheckInvariants: (path: string) => boolean;
    };
    for (const required of [
      "payoff.ts",
      "simulation.ts",
      "environment.ts",
      "prng.ts",
      "snapshot.ts",
      "fingerprint.ts",
      "explanation.ts",
      "statsMath.ts",
      "statistics.ts",
      "webgpuEngine.ts",
    ]) {
      expect(mod.CORE_FILES.has(required)).toBe(true);
    }
    expect(mod.CORE_DIRS).toContain("src/engine/");
    expect(mod.CORE_DIRS).toContain("src/analysis/");
    expect(mod.CORE_DIRS).toContain("src/compute/");
    expect(mod.shouldCheckInvariants("src/engine/new-rule.ts")).toBe(true);
    expect(mod.shouldCheckInvariants("src\\compute\\webgpu\\new.ts")).toBe(true);
    expect(mod.shouldCheckInvariants("docs/README.md")).toBe(false);
  });
});

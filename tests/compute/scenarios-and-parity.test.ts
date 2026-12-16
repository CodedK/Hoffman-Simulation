import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  aggregateScenarioRuns,
  analyzeCriticalPoint,
  createCapacitySweepScenarios,
  createPredefinedScenarios,
  deriveRunSeed,
  generateConfigForScenario,
} from "@/analysis/scenarios";
import { analyzeMultiRunResults } from "@/analysis/statistics";
import { runBatchSimulations } from "@/compute/webgpu/webgpuEngine";
import { DEFAULT_CONFIG } from "@/engine/config";
import { getPresetById } from "@/engine/presets";
import { describe, expect, it } from "vitest";

interface RegimeGolden {
  regime_baselines: {
    name: string;
    n_runs: number;
    steps: number;
    truth_share_mean_pct: number;
    baseline_share_pct: number;
    supports_hoffman: boolean | null;
    support_level: string;
  }[];
}

const golden: RegimeGolden = JSON.parse(
  readFileSync(resolve(process.cwd(), "tests/fixtures/python-v1.2-golden.json"), "utf-8"),
);

describe("Cross-language 4-regime statistical parity & scenario sweep framework", () => {
  it("reproduces Python v1.2 statistical verdicts across Regimes A, B, and C", async () => {
    const mapping = [
      { goldenName: "A_non_monotone_default", presetId: "non_monotone_default" },
      { goldenName: "B_zero_cost_aliasing", presetId: "zero_cost_aliasing" },
      { goldenName: "C_monotone_control", presetId: "monotone_control" },
    ];

    for (const { goldenName, presetId } of mapping) {
      const ref = golden.regime_baselines.find((r) => r.name === goldenName)!;
      const cfg = getPresetById(presetId).buildConfig(100);
      cfg.num_steps = ref.steps;
      const seeds = Array.from({ length: ref.n_runs }, (_, i) => 100 + i);
      const batch = await runBatchSimulations({ config: cfg, seeds, steps: ref.steps });
      const analysis = analyzeMultiRunResults(cfg, batch.results, {
        engine: batch.engine,
        stepsPerSecond: batch.stepsPerSecond,
      });

      if (ref.supports_hoffman === true) {
        expect(analysis.hoffman_verdict.supports_hoffman).toBe(true);
        expect(analysis.truth_vs_baseline.mean_share_pct).toBeLessThan(10);
      } else {
        // Monotone control must NOT support FBT
        expect(analysis.hoffman_verdict.supports_hoffman).not.toBe(true);
        expect(analysis.truth_vs_baseline.mean_share_pct).toBeGreaterThan(20);
      }
    }
  });

  it("derives deterministic seeds and executes capacity Pareto sweep cleanly", async () => {
    expect(deriveRunSeed("moderate", 0)).toBe(deriveRunSeed("moderate", 0));
    expect(deriveRunSeed("moderate", 0)).not.toBe(deriveRunSeed("moderate", 1));

    const predefined = createPredefinedScenarios(2, 200);
    expect(predefined.length).toBe(8);
    expect(predefined[0]!.name).toBe("ultra_stable");
    expect(predefined[7]!.name).toBe("apocalyptic");

    const capScenarios = createCapacitySweepScenarios([2, 8, 32], 4, 400);
    const results = [];
    for (const sc of capScenarios) {
      const cfg = generateConfigForScenario(DEFAULT_CONFIG, sc);
      const seeds = Array.from({ length: sc.runs_per_scenario }, (_, i) =>
        deriveRunSeed(sc.name, i),
      );
      const batch = await runBatchSimulations({ config: cfg, seeds, steps: sc.steps_per_run });
      results.push(
        aggregateScenarioRuns(
          DEFAULT_CONFIG,
          sc,
          batch.results,
          seeds,
          batch.engine,
          batch.stepsPerSecond,
        ),
      );
    }

    expect(results.length).toBe(3);
    // At 2 bins (coarse) vs 32 bins (fine), bin impurity drops sharply with capacity
    expect(results[0]!.aggregated.impure_bin_fraction).toBeGreaterThan(
      results[2]!.aggregated.impure_bin_fraction,
    );

    const cp = analyzeCriticalPoint(
      results,
      "truth_bins",
      capScenarios.map((s) => s.truth_bins ?? 8),
    );
    expect(cp.parameterValues).toEqual([2, 8, 32]);
    expect(cp.uiAdvantages.length).toBe(3);
  });

  it("falls back cleanly to Tier-1 SoA/Worker engine when WebGPU is requested without GPU adapter (Issue #22)", async () => {
    const cfg = getPresetById("non_monotone_default").buildConfig(77);
    cfg.num_steps = 100;
    const batch = await runBatchSimulations({
      config: cfg,
      seeds: [77, 78],
      steps: 100,
      backend: "webgpu",
    });
    expect(batch.results.truthPopulations.length).toBe(2);
    expect(batch.engine).toContain("SoA");
  });
});

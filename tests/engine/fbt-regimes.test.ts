import { getPresetById } from "@/engine/presets";
import { HoffmanSimulation } from "@/engine/simulation";
import { describe, expect, it } from "vitest";

function meanTruthShare(presetId: string, seeds: number[], steps: number): number {
  const shares: number[] = [];
  for (const seed of seeds) {
    const cfg = getPresetById(presetId).buildConfig(seed);
    cfg.num_steps = steps;
    const sim = new HoffmanSimulation(cfg);
    const res = sim.run(steps);
    if (!res.extinction && res.finalPopulation > 0) {
      shares.push(res.finalCounts.truth / res.finalPopulation);
    }
  }
  return shares.reduce((a, b) => a + b, 0) / Math.max(1, shares.length);
}

describe("Four core Fitness-Beats-Truth scientific regimes", () => {
  const seeds = [101, 102, 103, 104, 105, 106, 107, 108];

  it("Regime A (non-monotone default): interface strategies drive truth near extinction", () => {
    const avgShare = meanTruthShare("non_monotone_default", seeds, 1000);
    expect(avgShare).toBeLessThan(0.08);
  });

  it("Regime B (zero-cost aliasing control): truth still collapses with truth_cost=0", () => {
    const avgShare = meanTruthShare("zero_cost_aliasing", seeds, 1000);
    expect(avgShare).toBeLessThan(0.12);
  });

  it("Regime C (monotone negative control): truth remains competitive near/above neutral baseline", () => {
    const avgShare = meanTruthShare("monotone_control", seeds, 1000);
    expect(avgShare).toBeGreaterThan(0.24);
  });

  it("Regime D (2-species evolution without oracle): EvolvingUIAgent adapts band recall upward and outperforms truth", () => {
    const recallsInit: number[] = [];
    const recallsFinal: number[] = [];
    const evoShares: number[] = [];

    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const cfg = getPresetById("two_species_evolution").buildConfig(seed);
      cfg.num_steps = 4000;
      const sim = new HoffmanSimulation(cfg);
      const r0 = sim.evolvingBandRecall();
      if (r0 !== null) recallsInit.push(r0);
      const res = sim.run(4000);
      if (res.evolvingRecall !== null) recallsFinal.push(res.evolvingRecall);
      if (res.finalPopulation > 0) {
        evoShares.push(res.finalCounts.evolving_ui / res.finalPopulation);
      }
      expect(res.finalCounts.ui).toBe(0);
    }

    const avgInit = recallsInit.reduce((a, b) => a + b, 0) / recallsInit.length;
    const avgFinal = recallsFinal.reduce((a, b) => a + b, 0) / recallsFinal.length;
    const avgEvoShare = evoShares.reduce((a, b) => a + b, 0) / evoShares.length;

    expect(avgFinal).toBeGreaterThan(avgInit + 0.15);
    expect(avgFinal).toBeGreaterThan(0.5);
    expect(avgEvoShare).toBeGreaterThan(0.55);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  STRATEGY_GUIDE,
  bandOverlap,
  evolvingAlignment,
  exclusionOnset,
  fbtPreconditionPresent,
  fbtVerdict,
  inspectorLines,
  perKindStats,
  populationTrend,
  rollingBirthsDeaths,
  truthBinPurity,
  whyLines,
  winnerAttribution,
} from "@/analysis/explanation";
import { DEFAULT_CONFIG, cloneConfig } from "@/engine/config";
import { HoffmanSimulation } from "@/engine/simulation";
import { buildRules, buildSnapshot } from "@/engine/snapshot";
import type { StepMetrics } from "@/engine/types";
import { describe, expect, it } from "vitest";

interface ExplanationGolden {
  explanation_oracle: {
    purity_default: {
      label: string;
      lo: number;
      hi: number;
      good: number;
      size: number;
      good_frac: number;
      is_pure: boolean;
    }[];
    precond_default: boolean;
    purity_mono: {
      label: string;
      lo: number;
      hi: number;
      good: number;
      size: number;
      good_frac: number;
      is_pure: boolean;
    }[];
    precond_mono: boolean;
    overlap_cases: {
      pred: [number, number][];
      good: [number, number][];
      expected: { precision: number; recall: number; jaccard: number };
    }[];
  };
}

const golden: ExplanationGolden = JSON.parse(
  readFileSync(resolve(process.cwd(), "tests/fixtures/python-v1.2-golden.json"), "utf-8"),
);

describe("Pure explanation layer parity vs Python v1.2 golden oracle", () => {
  it("matches default non-monotone and monotone truthBinPurity cell-for-cell", () => {
    const rDefault = buildRules(DEFAULT_CONFIG, 0);
    const pDefault = truthBinPurity(rDefault);
    expect(fbtPreconditionPresent(rDefault)).toBe(golden.explanation_oracle.precond_default);
    expect(pDefault.length).toBe(golden.explanation_oracle.purity_default.length);
    for (let i = 0; i < pDefault.length; i++) {
      const got = pDefault[i]!;
      const exp = golden.explanation_oracle.purity_default[i]!;
      expect(got.label).toBe(exp.label);
      expect(got.lo).toBe(exp.lo);
      expect(got.hi).toBe(exp.hi);
      expect(got.good).toBe(exp.good);
      expect(got.size).toBe(exp.size);
      expect(got.goodFrac).toBeCloseTo(exp.good_frac, 12);
      expect(got.isPure).toBe(exp.is_pure);
    }

    const monoCfg = cloneConfig(DEFAULT_CONFIG);
    monoCfg.payoff.good_bands = [[128, 255]];
    const rMono = buildRules(monoCfg, 0);
    const pMono = truthBinPurity(rMono);
    expect(fbtPreconditionPresent(rMono)).toBe(golden.explanation_oracle.precond_mono);
    for (let i = 0; i < pMono.length; i++) {
      expect(pMono[i]!.goodFrac).toBeCloseTo(
        golden.explanation_oracle.purity_mono[i]!.good_frac,
        12,
      );
      expect(pMono[i]!.isPure).toBe(golden.explanation_oracle.purity_mono[i]!.is_pure);
    }
  });

  it("deduplicates overlapping intervals identically in bandOverlap", () => {
    for (const c of golden.explanation_oracle.overlap_cases) {
      const got = bandOverlap(c.pred, c.good);
      expect(got.precision).toBeCloseTo(c.expected.precision, 12);
      expect(got.recall).toBeCloseTo(c.expected.recall, 12);
      expect(got.jaccard).toBeCloseTo(c.expected.jaccard, 12);
    }
  });

  it("produces honest verdicts, trends, exclusion onset, and zero em-dashes in UI copy", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.seed = 42;
    cfg.num_steps = 80;
    const sim = new HoffmanSimulation(cfg);
    sim.captureRecords = true;
    const history: StepMetrics[] = [];
    let snap = buildSnapshot(sim);

    // Early verdict (< 40 steps) must be insufficient
    expect(fbtVerdict(snap, history).status).toBe("insufficient");

    for (let s = 0; s < 80; s++) {
      const st = sim.runOneStep(s);
      snap = buildSnapshot(sim, st);
      history.push(snap.metrics);
    }

    const v = fbtVerdict(snap, history);
    expect(["supports_fbt", "inconclusive", "contradicts"]).toContain(v.status);
    expect(v.headline).not.toContain("\u2014");
    expect(v.detail).not.toContain("\u2014");

    const lines = whyLines(snap, history);
    expect(lines.join("\n")).not.toContain("\u2014");

    const firstAgent = snap.agents[0];
    expect(firstAgent).toBeDefined();
    const insp = inspectorLines(snap, firstAgent!);
    expect(insp.join("\n")).not.toContain("\u2014");

    const pk = perKindStats(snap);
    expect(pk.reduce((a, k) => a + k.count, 0)).toBe(snap.metrics.population);
    expect(populationTrend(history, "ui").count).toBe(snap.metrics.counts.ui);
    expect(rollingBirthsDeaths(history).ui[0]).toBeGreaterThanOrEqual(0);
    expect(evolvingAlignment(snap)).not.toBeNull();
    expect(exclusionOnset(history, "ui")).toBeNull();
  });

  it("handles monotone control and single-side allocations honestly", () => {
    const monoCfg = cloneConfig(DEFAULT_CONFIG);
    monoCfg.seed = 5;
    monoCfg.payoff.good_bands = [[128, 255]];
    monoCfg.perception.truth_cost = 0;
    monoCfg.perception.ui_cost = 0;
    const sim = new HoffmanSimulation(monoCfg);
    const history: StepMetrics[] = [];
    let snap = buildSnapshot(sim);
    for (let s = 0; s < 60; s++) {
      const st = sim.runOneStep(s);
      snap = buildSnapshot(sim, st);
      history.push(snap.metrics);
    }
    const v = fbtVerdict(snap, history);
    expect(v.status).toBe("control_precondition_absent");

    // Single-side run cannot evaluate FBT
    const singleCfg = cloneConfig(DEFAULT_CONFIG);
    singleCfg.seed = 5;
    singleCfg.initial_agent_types = ["ui"];
    singleCfg.mutation_respects_initial_types = true;
    const sSim = new HoffmanSimulation(singleCfg);
    const sHist: StepMetrics[] = [];
    let sSnap = buildSnapshot(sSim);
    for (let s = 0; s < 50; s++) {
      const st = sSim.runOneStep(s);
      sSnap = buildSnapshot(sSim, st);
      sHist.push(sSnap.metrics);
    }
    expect(fbtVerdict(sSnap, sHist).status).toBe("insufficient");
  });

  it("explains who is leading and why Static UI oracle wins in 3-way runs vs Evolving UI in 2-species runs", () => {
    // Zero em-dashes across STRATEGY_GUIDE
    for (const kind of ["truth", "ui", "evolving_ui"] as const) {
      const p = STRATEGY_GUIDE[kind];
      expect(`${p.shortRole} ${p.represents} ${p.howItSees} ${p.whyItWinsOrLoses}`).not.toContain(
        "\u2014",
      );
    }

    // 3-way default run -> Static UI leads and explains oracle head start + suggests 2-species evolution
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.seed = 42;
    cfg.num_steps = 200;
    const sim = new HoffmanSimulation(cfg);
    const history: StepMetrics[] = [];
    let snap = buildSnapshot(sim);
    for (let s = 0; s < 200; s++) {
      const st = sim.runOneStep(s);
      snap = buildSnapshot(sim, st);
      history.push(snap.metrics);
    }
    const win = winnerAttribution(snap, history);
    expect(win.leaderKind).toBe("ui");
    expect(win.suggestedPresetId).toBe("two_species_evolution");
    expect(win.reasons.join(" ")).toMatch(/oracle/i);
    expect(win.reasons.join(" ")).toMatch(/Evolving UI/);
    expect(win.summary).not.toContain("\u2014");
    expect(win.reasons.join(" ")).not.toContain("\u2014");
  });
});

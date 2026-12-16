import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type MultiRunResults,
  StatisticalValidator,
  analyzeMultiRunResults,
  toStrictJson,
} from "@/analysis/statistics";
import {
  pairedTTestPower,
  studentTCdf,
  studentTPpf,
  studentTTwoSidedP,
  vovkSellkeMpr,
} from "@/analysis/statsMath";
import { DEFAULT_CONFIG } from "@/engine/config";
import { describe, expect, it } from "vitest";

interface GoldenOracle {
  stats_oracle: {
    t_cdf_cases: { t: number; df: number; cdf: number; two_sided_p: number }[];
    t_ppf_cases: { p: number; df: number; ppf: number }[];
    power_cases: { n: number; dz: number; alpha: number; power: number }[];
    mpr_cases: { p: number; mpr: number }[];
    dominance_cases: {
      name: string;
      truth: number[];
      ui: number[];
      expected: {
        p_value: number;
        effect_size: number;
        confidence_interval: [number, number];
        power: number;
        significant: boolean;
        bayes_factor_bound: number;
      };
    }[];
    share_cases: {
      name: string;
      shares: number[];
      baseline: number;
      expected: {
        mean_share_pct: number;
        baseline_share_pct: number;
        p_below_baseline: number;
        significantly_below: boolean;
        p_above_baseline: number;
        significantly_above: boolean;
      };
    }[];
  };
}

const golden: GoldenOracle = JSON.parse(
  readFileSync(resolve(process.cwd(), "tests/fixtures/python-v1.2-golden.json"), "utf-8"),
);

describe("Numerical statsMath parity vs SciPy v1.2 golden oracle", () => {
  it("matches scipy.stats.t.cdf and two-sided p-values to < 1e-12", () => {
    for (const c of golden.stats_oracle.t_cdf_cases) {
      expect(studentTCdf(c.t, c.df)).toBeCloseTo(c.cdf, 12);
      expect(studentTTwoSidedP(c.t, c.df)).toBeCloseTo(c.two_sided_p, 12);
    }
  });

  it("matches scipy.stats.t.ppf quantiles to relative tolerance < 1e-10", () => {
    for (const c of golden.stats_oracle.t_ppf_cases) {
      const got = studentTPpf(c.p, c.df);
      const relErr = Math.abs(got - c.ppf) / Math.max(1, Math.abs(c.ppf));
      expect(relErr).toBeLessThan(1e-10);
    }
  });

  it("matches scipy.stats.nct paired power to < 1e-6", () => {
    for (const c of golden.stats_oracle.power_cases) {
      expect(pairedTTestPower(c.n, c.dz, c.alpha)).toBeCloseTo(c.power, 6);
    }
  });

  it("matches Vovk-Sellke MPR exactly including zero-p cap", () => {
    for (const c of golden.stats_oracle.mpr_cases) {
      const got = vovkSellkeMpr(c.p);
      if (c.mpr > 1e100) {
        expect(got).toBe(c.mpr);
      } else {
        expect(Math.abs(got - c.mpr) / Math.max(1, c.mpr)).toBeLessThan(1e-12);
      }
    }
  });

  it("matches StatisticalValidator.analyzeDominance across all golden cases", () => {
    const validator = new StatisticalValidator(0.05);
    for (const c of golden.stats_oracle.dominance_cases) {
      const got = validator.analyzeDominance(c.truth, c.ui);
      expect(got.significant).toBe(c.expected.significant);
      expect(got.p_value).toBeCloseTo(c.expected.p_value, 10);
      expect(got.effect_size).toBeCloseTo(c.expected.effect_size, 10);
      expect(got.confidence_interval[0]).toBeCloseTo(c.expected.confidence_interval[0], 10);
      expect(got.confidence_interval[1]).toBeCloseTo(c.expected.confidence_interval[1], 10);
      expect(got.power).toBeCloseTo(c.expected.power, 6);
      if (c.expected.bayes_factor_bound > 1e100) {
        expect(got.bayes_factor_bound).toBe(c.expected.bayes_factor_bound);
      } else {
        expect(
          Math.abs(got.bayes_factor_bound - c.expected.bayes_factor_bound) /
            Math.max(1, c.expected.bayes_factor_bound),
        ).toBeLessThan(1e-9);
      }
    }
  });

  it("matches shareBelowBaseline including IEEE-754 constant 100/3 cancellation guard", () => {
    const validator = new StatisticalValidator(0.05);
    for (const c of golden.stats_oracle.share_cases) {
      const got = validator.shareBelowBaseline(c.shares, c.baseline);
      expect(got.significantly_below).toBe(c.expected.significantly_below);
      expect(got.significantly_above).toBe(c.expected.significantly_above);
      expect(got.p_below_baseline).toBeCloseTo(c.expected.p_below_baseline, 10);
      expect(got.p_above_baseline).toBeCloseTo(c.expected.p_above_baseline, 10);
    }
  });
});

describe("Allocation-aware verdict debiasing & strict JSON invariants", () => {
  it("never scores a neutral 20/20/20 batch as supporting Hoffman despite pooled interface > truth", () => {
    for (const n of [5, 10, 30]) {
      const neutral: MultiRunResults = {
        truthPopulations: Array(n).fill(20),
        uiPopulations: Array(n).fill(20),
        evolvingUiPopulations: Array(n).fill(20),
        interfacePopulations: Array(n).fill(40),
        truthShares: Array(n).fill((20 / 60) * 100),
        extinctionRates: Array(n).fill(false),
        convergenceSteps: Array(n).fill(100),
        evolvingRecalls: Array(n).fill(0.25),
      };
      const analysis = analyzeMultiRunResults(DEFAULT_CONFIG, neutral);
      expect(analysis.hoffman_verdict.supports_hoffman).toBeNull();
      expect(analysis.hoffman_verdict.support_level).toBe("INCONCLUSIVE");
    }
  });

  it("excludes total-extinction runs from truth_vs_baseline so 0/0 extinction cannot fake FBT support", () => {
    const mostlyExtinct: MultiRunResults = {
      truthPopulations: [0, 0, 0, 0, 20],
      uiPopulations: [0, 0, 0, 0, 20],
      evolvingUiPopulations: [0, 0, 0, 0, 20],
      interfacePopulations: [0, 0, 0, 0, 40],
      truthShares: [0, 0, 0, 0, 33.3333333333],
      extinctionRates: [true, true, true, true, false],
      convergenceSteps: [50, 60, 70, 80, 1000],
      evolvingRecalls: [null, null, null, null, 0.3],
    };
    const analysis = analyzeMultiRunResults(DEFAULT_CONFIG, mostlyExtinct);
    expect(analysis.truth_vs_baseline.non_extinct_runs).toBe(1);
    expect(analysis.hoffman_verdict.supports_hoffman).toBeNull();
  });

  it("emits strictly RFC 8259 compliant JSON (no NaN or Infinity literals)", () => {
    const raw = toStrictJson({
      a: 1,
      b: Number.NaN,
      c: Number.POSITIVE_INFINITY,
      d: Number.NEGATIVE_INFINITY,
    });
    expect(raw).not.toMatch(/NaN|Infinity/);
    expect(JSON.parse(raw)).toEqual({ a: 1, b: null, c: null, d: null });
  });
});

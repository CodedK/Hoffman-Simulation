import { AGENT_TYPES_ORDERED, type SimulationConfig } from "@/engine/types";
import {
  isClose,
  isConstantSample,
  pairedTTestPower,
  sampleMean,
  sampleStd,
  studentTPpf,
  studentTTwoSidedP,
  vovkSellkeMpr,
} from "./statsMath";

export const MIN_SAMPLES = 2;
export const DEFAULT_BASE_SEED = 12345;
export const EFFECT_SIZE_THRESHOLD = 0.2;
export const LARGE_EFFECT_THRESHOLD = 0.8;
export const DEGENERATE_EFFECT_SIZE = 1000.0;

export interface StatisticalResult {
  readonly p_value: number;
  readonly effect_size: number;
  readonly confidence_interval: readonly [number, number];
  readonly power: number;
  readonly interpretation: string;
  readonly significant: boolean;
  readonly bayes_factor_bound: number;
}

export interface MultiRunResults {
  readonly truthPopulations: number[];
  readonly uiPopulations: number[];
  readonly evolvingUiPopulations: number[];
  readonly interfacePopulations: number[];
  readonly truthShares: number[];
  readonly extinctionRates: boolean[];
  readonly convergenceSteps: number[];
  readonly evolvingRecalls: (number | null)[];
}

export interface ShareBaselineCheck {
  readonly mean_share_pct: number;
  readonly baseline_share_pct: number;
  readonly p_below_baseline: number;
  readonly significantly_below: boolean;
  readonly p_above_baseline: number;
  readonly significantly_above: boolean;
  readonly non_extinct_runs?: number;
}

export interface HoffmanVerdict {
  readonly supports_hoffman: boolean | null;
  readonly support_level: "STRONG" | "MODERATE" | "INCONCLUSIVE";
  readonly confidence: string;
  readonly effect_size: number;
  readonly conclusion: string;
}

export interface ComprehensiveAnalysis {
  readonly descriptive: {
    readonly truth_pop_mean: number;
    readonly truth_pop_std: number;
    readonly ui_pop_mean: number;
    readonly ui_pop_std: number;
    readonly evolving_ui_pop_mean: number;
    readonly evolving_ui_pop_std: number;
    readonly interface_pop_mean: number;
    readonly interface_pop_std: number;
    readonly truth_share_mean_pct: number;
    readonly truth_share_std_pct: number;
    readonly extinction_rate: number;
    readonly avg_convergence_steps: number;
  };
  readonly population_dominance: StatisticalResult;
  readonly primary_endpoint: string;
  readonly endpoint_note: string;
  readonly truth_vs_baseline: ShareBaselineCheck & { readonly non_extinct_runs: number };
  readonly sample_size: number;
  readonly power_analysis: {
    readonly population: number;
    readonly note: string;
  };
  readonly hoffman_verdict: HoffmanVerdict;
  readonly engine?: string;
  readonly steps_per_second?: number;
}

function validateFiniteSamples(name: string, data: readonly number[], min = MIN_SAMPLES): number[] {
  if (data.length < min) {
    throw new Error(`${name} requires at least ${min} observations, got ${data.length}`);
  }
  const vals = data.map(Number);
  for (const v of vals) {
    if (!Number.isFinite(v)) {
      throw new Error(`${name} requires finite numeric observations`);
    }
  }
  return vals;
}

function formatPValue(p: number): string {
  if (p === 0) return "0";
  if (p >= 0.001) return Number(p.toPrecision(3)).toString();
  return p.toExponential(2);
}

export class StatisticalValidator {
  readonly alpha: number;

  constructor(alpha = 0.05) {
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
      throw new Error(`alpha must be a finite number in (0, 1), got ${alpha}`);
    }
    this.alpha = alpha;
  }

  calculateCohensD(group1: readonly number[], group2: readonly number[]): number {
    const g1 = validateFiniteSamples("calculateCohensD group1", group1);
    const g2 = validateFiniteSamples("calculateCohensD group2", group2);
    const m1 = sampleMean(g1);
    const m2 = sampleMean(g2);

    if (isConstantSample(g1) && isConstantSample(g2)) {
      if (isClose(m1, m2)) return 0;
      throw new Error(
        "calculateCohensD: zero pooled variance with unequal means; Cohen's d is undefined",
      );
    }

    const s1 = sampleStd(g1, 1);
    const s2 = sampleStd(g2, 1);
    const pooled = Math.sqrt(
      ((g1.length - 1) * s1 * s1 + (g2.length - 1) * s2 * s2) / (g1.length + g2.length - 2),
    );
    if (pooled === 0) {
      if (isClose(m1, m2)) return 0;
      throw new Error(
        "calculateCohensD: zero pooled variance with unequal means; Cohen's d is undefined",
      );
    }
    return (m1 - m2) / pooled;
  }

  interpretEffectSize(cohensD: number): "negligible" | "small" | "medium" | "large" {
    const absD = Math.abs(cohensD);
    if (absD < 0.2) return "negligible";
    if (absD < 0.5) return "small";
    if (absD < 0.8) return "medium";
    return "large";
  }

  welchTTest(group1: readonly number[], group2: readonly number[]): readonly [number, number] {
    const g1 = validateFiniteSamples("welchTTest group1", group1);
    const g2 = validateFiniteSamples("welchTTest group2", group2);
    const m1 = sampleMean(g1);
    const m2 = sampleMean(g2);

    if (isConstantSample(g1) && isConstantSample(g2)) {
      if (isClose(m1, m2)) return [0, 1];
      return [m1 > m2 ? DEGENERATE_EFFECT_SIZE : -DEGENERATE_EFFECT_SIZE, 0];
    }

    const s1 = sampleStd(g1, 1);
    const s2 = sampleStd(g2, 1);
    const v1 = (s1 * s1) / g1.length;
    const v2 = (s2 * s2) / g2.length;
    const se = Math.sqrt(v1 + v2);
    if (se === 0) {
      return isClose(m1, m2)
        ? [0, 1]
        : [m1 > m2 ? DEGENERATE_EFFECT_SIZE : -DEGENERATE_EFFECT_SIZE, 0];
    }

    const t = (m1 - m2) / se;
    const num = (v1 + v2) * (v1 + v2);
    const denom = (v1 * v1) / (g1.length - 1) + (v2 * v2) / (g2.length - 1);
    const df = num / denom;
    return [t, studentTTwoSidedP(t, df)];
  }

  calculateConfidenceInterval(
    data: readonly number[],
    confidence = 0.95,
  ): readonly [number, number] {
    if (!Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
      throw new Error(`confidence must be in (0, 1), got ${confidence}`);
    }
    const vals = validateFiniteSamples("calculateConfidenceInterval", data);
    const mean = sampleMean(vals);
    if (isConstantSample(vals)) {
      return [mean, mean];
    }
    const sem = sampleStd(vals, 1) / Math.sqrt(vals.length);
    const tCrit = studentTPpf((1 + confidence) / 2, vals.length - 1);
    const margin = tCrit * sem;
    return [mean - margin, mean + margin];
  }

  analyzeDominance(truthPops: readonly number[], uiPops: readonly number[]): StatisticalResult {
    if (truthPops.length !== uiPops.length) {
      throw new Error(
        `analyzeDominance requires paired samples of equal length; got ${truthPops.length} and ${uiPops.length}`,
      );
    }
    const truthVals = validateFiniteSamples("analyzeDominance truthPops", truthPops);
    const uiVals = validateFiniteSamples("analyzeDominance uiPops", uiPops);
    const n = truthVals.length;
    const diffs = truthVals.map((t, i) => t - uiVals[i]!);

    const meanDiff = sampleMean(diffs);
    const constDiff = isConstantSample(diffs);
    const sdDiff = constDiff ? 0 : sampleStd(diffs, 1);
    const zeroMean = isClose(meanDiff, 0);

    let pValue: number;
    if (constDiff || sdDiff === 0) {
      pValue = zeroMean ? 1.0 : 0.0;
    } else {
      const tStat = meanDiff / (sdDiff / Math.sqrt(n));
      pValue = studentTTwoSidedP(tStat, n - 1);
      if (!Number.isFinite(pValue)) {
        pValue = zeroMean ? 1.0 : 0.0;
      }
    }

    let effectSize: number;
    try {
      effectSize = this.calculateCohensD(truthVals, uiVals);
    } catch {
      effectSize =
        sampleMean(truthVals) < sampleMean(uiVals)
          ? -DEGENERATE_EFFECT_SIZE
          : DEGENERATE_EFFECT_SIZE;
    }

    const ci = this.calculateConfidenceInterval(diffs);
    const power =
      constDiff || sdDiff === 0
        ? zeroMean
          ? pairedTTestPower(n, 0, this.alpha)
          : 1.0
        : pairedTTestPower(n, meanDiff / sdDiff, this.alpha);

    const significant = pValue < this.alpha;
    const interpretation = this.generateInterpretation(
      truthVals,
      uiVals,
      pValue,
      effectSize,
      significant,
    );

    return {
      p_value: pValue,
      effect_size: effectSize,
      confidence_interval: ci,
      power,
      interpretation,
      significant,
      bayes_factor_bound: vovkSellkeMpr(pValue),
    };
  }

  private generateInterpretation(
    truthVals: readonly number[],
    uiVals: readonly number[],
    pValue: number,
    effectSize: number,
    significant: boolean,
  ): string {
    const truthMean = sampleMean(truthVals);
    const uiMean = sampleMean(uiVals);
    const effectDesc = this.interpretEffectSize(effectSize);
    const pStr = formatPValue(pValue);
    const dStr = effectSize.toFixed(3);

    if (!significant) {
      return `No significant difference between strategies (paired test, p = ${pStr}). Effect size is ${effectDesc} (d = ${dStr}). Both strategies appear equally viable.`;
    }
    if (truthMean > uiMean) {
      return `Truth agents significantly outperformed interface agents (paired test, p = ${pStr}). Effect size is ${effectDesc} (d = ${dStr}). This suggests truthful perception provided a fitness advantage.`;
    }
    return `Interface agents significantly outperformed truth agents (paired test, p = ${pStr}). Effect size is ${effectDesc} (d = ${dStr}). This is consistent with Hoffman's fitness-beats-truth theorem.`;
  }

  shareBelowBaseline(shares: readonly number[], baselinePct: number): ShareBaselineCheck {
    const vals = validateFiniteSamples("shareBelowBaseline", shares);
    if (!Number.isFinite(baselinePct)) {
      throw new Error(`baselinePct must be finite, got ${baselinePct}`);
    }
    const mean = sampleMean(vals);
    const atBaseline = isClose(mean, baselinePct);

    let pBelow: number;
    let pAbove: number;
    if (isConstantSample(vals)) {
      if (atBaseline) {
        pBelow = 1.0;
        pAbove = 1.0;
      } else {
        pBelow = mean < baselinePct ? 0.0 : 1.0;
        pAbove = mean > baselinePct ? 0.0 : 1.0;
      }
    } else {
      const sd = sampleStd(vals, 1);
      if (sd === 0) {
        pBelow = atBaseline ? 1.0 : mean < baselinePct ? 0.0 : 1.0;
        pAbove = atBaseline ? 1.0 : mean > baselinePct ? 0.0 : 1.0;
      } else {
        const tStat = (mean - baselinePct) / (sd / Math.sqrt(vals.length));
        const pTwo = studentTTwoSidedP(tStat, vals.length - 1);
        pBelow = mean < baselinePct ? pTwo / 2 : 1 - pTwo / 2;
        pAbove = mean > baselinePct ? pTwo / 2 : 1 - pTwo / 2;
      }
    }

    return {
      mean_share_pct: mean,
      baseline_share_pct: baselinePct,
      p_below_baseline: pBelow,
      significantly_below: pBelow < this.alpha,
      p_above_baseline: pAbove,
      significantly_above: pAbove < this.alpha,
    };
  }
}

export function neutralTruthSharePct(
  config: Pick<SimulationConfig, "initial_agent_types">,
): number {
  const types = config.initial_agent_types.length
    ? config.initial_agent_types
    : [...AGENT_TYPES_ORDERED];
  const truthCount = types.filter((t) => t === "truth").length;
  return types.length > 0 ? (truthCount / types.length) * 100 : 0;
}

export function analyzeMultiRunResults(
  config: Pick<SimulationConfig, "initial_agent_types">,
  results: MultiRunResults,
  meta?: { engine?: string; stepsPerSecond?: number; alpha?: number },
): ComprehensiveAnalysis {
  const validator = new StatisticalValidator(meta?.alpha ?? 0.05);

  const descriptive = {
    truth_pop_mean: sampleMean(results.truthPopulations),
    truth_pop_std: sampleStd(results.truthPopulations, 0),
    ui_pop_mean: sampleMean(results.uiPopulations),
    ui_pop_std: sampleStd(results.uiPopulations, 0),
    evolving_ui_pop_mean: sampleMean(results.evolvingUiPopulations),
    evolving_ui_pop_std: sampleStd(results.evolvingUiPopulations, 0),
    interface_pop_mean: sampleMean(results.interfacePopulations),
    interface_pop_std: sampleStd(results.interfacePopulations, 0),
    truth_share_mean_pct: sampleMean(results.truthShares),
    truth_share_std_pct: sampleStd(results.truthShares, 0),
    extinction_rate: sampleMean(results.extinctionRates.map((b) => (b ? 1 : 0))),
    avg_convergence_steps: sampleMean(results.convergenceSteps),
  };

  const popAnalysis = validator.analyzeDominance(
    results.truthPopulations,
    results.interfacePopulations,
  );

  const baselinePct = neutralTruthSharePct(config);
  const nonExtinctShares = results.truthShares.filter((_, i) => !results.extinctionRates[i]);

  let truthVsBaseline: ShareBaselineCheck & { readonly non_extinct_runs: number };
  if (nonExtinctShares.length >= MIN_SAMPLES) {
    truthVsBaseline = {
      ...validator.shareBelowBaseline(nonExtinctShares, baselinePct),
      non_extinct_runs: nonExtinctShares.length,
    };
  } else {
    truthVsBaseline = {
      mean_share_pct: nonExtinctShares.length > 0 ? sampleMean(nonExtinctShares) : 0,
      baseline_share_pct: baselinePct,
      p_below_baseline: 1.0,
      significantly_below: false,
      p_above_baseline: 1.0,
      significantly_above: false,
      non_extinct_runs: nonExtinctShares.length,
    };
  }

  const verdict = generateHoffmanVerdict(popAnalysis, truthVsBaseline);

  return {
    descriptive,
    population_dominance: popAnalysis,
    primary_endpoint:
      "Paired truth-vs-interface (ui + evolving_ui) final population difference across runs",
    endpoint_note:
      "Population share is a deterministic transform of the same population counts and is included descriptively only, not as independent evidence.",
    truth_vs_baseline: truthVsBaseline,
    sample_size: results.truthPopulations.length,
    power_analysis: {
      population: popAnalysis.power,
      note: "Post-hoc power at the observed effect size; a monotone transform of the p-value, reported for completeness only.",
    },
    hoffman_verdict: verdict,
    engine: meta?.engine,
    steps_per_second: meta?.stepsPerSecond,
  };
}

function generateHoffmanVerdict(
  popAnalysis: StatisticalResult,
  truthVsBaseline: ShareBaselineCheck & { readonly non_extinct_runs: number },
): HoffmanVerdict {
  const pValue = popAnalysis.p_value;
  const effectSize = popAnalysis.effect_size;
  const significant = popAnalysis.significant;
  const confidence = `p = ${formatPValue(pValue)}`;

  const interfaceDirection = effectSize < 0;
  const below = truthVsBaseline.significantly_below;
  const above = truthVsBaseline.significantly_above;
  const meanShare = truthVsBaseline.mean_share_pct;
  const baseline = truthVsBaseline.baseline_share_pct;
  const bigEffect = Math.abs(effectSize) > EFFECT_SIZE_THRESHOLD;

  if (baseline <= 0 || baseline >= 100) {
    return {
      supports_hoffman: null,
      support_level: "INCONCLUSIVE",
      confidence,
      effect_size: effectSize,
      conclusion: `Single-side initial allocation (truth baseline ${baseline.toFixed(1)}%): cannot evaluate fitness-beats-truth without both truth and interface kinds.`,
    };
  }

  if (truthVsBaseline.non_extinct_runs < MIN_SAMPLES) {
    return {
      supports_hoffman: null,
      support_level: "INCONCLUSIVE",
      confidence,
      effect_size: effectSize,
      conclusion: `Insufficient non-extinct runs to evaluate truth share against neutral baseline (${baseline.toFixed(1)}%).`,
    };
  }

  if (interfaceDirection && significant && bigEffect && below) {
    const level = Math.abs(effectSize) > LARGE_EFFECT_THRESHOLD ? "STRONG" : "MODERATE";
    return {
      supports_hoffman: true,
      support_level: level,
      confidence,
      effect_size: effectSize,
      conclusion: `${level} evidence supporting Hoffman's fitness-beats-truth theorem: interface dominated and truth's share (${meanShare.toFixed(1)}%) fell significantly below its neutral baseline (${baseline.toFixed(1)}%); d = ${effectSize.toFixed(3)}.`,
    };
  }

  if (!interfaceDirection && significant && bigEffect && above) {
    const level = Math.abs(effectSize) > LARGE_EFFECT_THRESHOLD ? "STRONG" : "MODERATE";
    return {
      supports_hoffman: false,
      support_level: level,
      confidence,
      effect_size: effectSize,
      conclusion: `${level} evidence contradicting Hoffman's theorem: truth agents dominated and truth's share (${meanShare.toFixed(1)}%) rose significantly above its neutral baseline (${baseline.toFixed(1)}%); d = ${effectSize.toFixed(3)}.`,
    };
  }

  let conclusion: string;
  if (interfaceDirection && !below) {
    conclusion = `Interface out-numbers truth, but truth's share (${meanShare.toFixed(1)}%) is NOT significantly below its neutral baseline (${baseline.toFixed(1)}%). The gap is consistent with the initial allocation rather than a per-capita disadvantage.`;
  } else if (!interfaceDirection && significant && bigEffect && !above) {
    conclusion = `Truth out-numbers interface, but truth's share (${meanShare.toFixed(1)}%) is NOT significantly above its neutral baseline (${baseline.toFixed(1)}%). The gap is consistent with the initial allocation rather than a per-capita advantage.`;
  } else {
    conclusion = `No decisive per-capita difference at this sample size (truth share ${meanShare.toFixed(1)}% vs baseline ${baseline.toFixed(1)}%).`;
  }

  return {
    supports_hoffman: null,
    support_level: "INCONCLUSIVE",
    confidence,
    effect_size: effectSize,
    conclusion,
  };
}

/** Strict RFC 8259 JSON serializer replacing non-finite numbers with null. */
export function toStrictJson(value: unknown, indent = 2): string {
  return JSON.stringify(
    value,
    (_key, v: unknown) => (typeof v === "number" && !Number.isFinite(v) ? null : v),
    indent,
  );
}

import { cloneConfig } from "@/engine/config";
import { sha256Hex } from "@/engine/fingerprint";
import { buildRules } from "@/engine/snapshot";
import type { SimulationConfig } from "@/engine/types";
import { truthBinPurity } from "./explanation";
import {
  MIN_SAMPLES,
  type MultiRunResults,
  StatisticalValidator,
  neutralTruthSharePct,
} from "./statistics";
import { sampleMean, sampleStd } from "./statsMath";

export interface ScenarioConfig {
  readonly name: string;
  readonly description: string;
  readonly environment_update_frequency: number;
  readonly mutation_rate: number;
  readonly environment_volatility: number;
  readonly catastrophe_frequency: number;
  readonly runs_per_scenario: number;
  readonly steps_per_run: number;
  readonly truth_bins: number | null;
}

export interface ScenarioRunEntry {
  readonly runId: number;
  readonly seed: number;
  readonly truthPopulation: number;
  readonly uiPopulation: number;
  readonly totalPopulation: number;
  readonly extinction: boolean;
  readonly convergenceSteps: number;
  readonly truthDominates: boolean;
  readonly uiDominates: boolean;
}

export interface ScenarioAggregated {
  readonly truth_mean_population: number;
  readonly ui_mean_population: number;
  readonly truth_std_population: number;
  readonly ui_std_population: number;
  readonly truth_mean_share_pct: number;
  readonly neutral_truth_baseline_pct: number;
  readonly p_below_baseline: number;
  readonly truth_below_baseline: boolean;
  readonly truth_dominance_rate: number;
  readonly ui_dominance_rate: number;
  readonly extinction_rate: number;
  readonly avg_convergence_steps: number;
  readonly statistical_significance: boolean;
  readonly p_value: number;
  readonly effect_size: number;
  readonly ui_advantage: number;
  readonly supports_hoffman: boolean;
  readonly impure_bin_fraction: number;
}

export interface ScenarioResult {
  readonly scenario: ScenarioConfig;
  readonly runs: ScenarioRunEntry[];
  readonly aggregated: ScenarioAggregated;
  readonly engine: string;
  readonly stepsPerSecond: number;
}

export interface CriticalPointAnalysis {
  readonly parameterName: string;
  readonly parameterValues: number[];
  readonly uiAdvantages: number[];
  readonly uiDominanceRates: number[];
  readonly pValues: number[];
  readonly effectSizes: number[];
  readonly criticalIndex: number | null;
  readonly criticalValue: number | null;
  readonly hoffmanThresholdFound: boolean;
}

export function createPredefinedScenarios(
  runsPerScenario = 8,
  stepsPerRun = 1500,
): ScenarioConfig[] {
  const base = { runs_per_scenario: runsPerScenario, steps_per_run: stepsPerRun, truth_bins: null };
  return [
    {
      ...base,
      name: "ultra_stable",
      description: "Ultra-stable environment with minimal drift",
      environment_update_frequency: 5000,
      mutation_rate: 0.02,
      environment_volatility: 0.1,
      catastrophe_frequency: 0.01,
    },
    {
      ...base,
      name: "low_variability",
      description: "Low environmental variability",
      environment_update_frequency: 2000,
      mutation_rate: 0.05,
      environment_volatility: 0.3,
      catastrophe_frequency: 0.05,
    },
    {
      ...base,
      name: "moderate_low",
      description: "Moderate-low environmental pressure",
      environment_update_frequency: 1000,
      mutation_rate: 0.08,
      environment_volatility: 0.5,
      catastrophe_frequency: 0.1,
    },
    {
      ...base,
      name: "moderate",
      description: "Moderate environmental variability",
      environment_update_frequency: 500,
      mutation_rate: 0.15,
      environment_volatility: 0.7,
      catastrophe_frequency: 0.2,
    },
    {
      ...base,
      name: "moderate_high",
      description: "Moderate-high environmental pressure",
      environment_update_frequency: 300,
      mutation_rate: 0.2,
      environment_volatility: 0.9,
      catastrophe_frequency: 0.3,
    },
    {
      ...base,
      name: "high_variability",
      description: "High environmental variability",
      environment_update_frequency: 200,
      mutation_rate: 0.25,
      environment_volatility: 1.2,
      catastrophe_frequency: 0.4,
    },
    {
      ...base,
      name: "extreme_chaos",
      description: "Extreme environmental chaos",
      environment_update_frequency: 100,
      mutation_rate: 0.35,
      environment_volatility: 1.5,
      catastrophe_frequency: 0.6,
    },
    {
      ...base,
      name: "apocalyptic",
      description: "Apocalyptic environmental conditions",
      environment_update_frequency: 50,
      mutation_rate: 0.5,
      environment_volatility: 2.0,
      catastrophe_frequency: 0.8,
    },
  ];
}

export function createCapacitySweepScenarios(
  binsList: readonly number[] = [2, 4, 8, 16, 32, 64],
  runsPerScenario = 10,
  stepsPerRun = 1500,
): ScenarioConfig[] {
  return binsList.map((bins) => {
    const b = Math.trunc(bins);
    if (b < 2 || b > 64) {
      throw new Error(`truth_bins must be an integer in [2, 64], got ${bins}`);
    }
    const bits = Math.round(Math.log2(b));
    return {
      name: `capacity_${bits}bit_${b}bins`,
      description: `Perceptual capacity: ${bits} bits (${b} truth bins)`,
      environment_update_frequency: 500,
      mutation_rate: 0.05,
      environment_volatility: 0.5,
      catastrophe_frequency: 0.2,
      runs_per_scenario: runsPerScenario,
      steps_per_run: stepsPerRun,
      truth_bins: b,
    };
  });
}

export function generateConfigForScenario(
  baseConfig: SimulationConfig,
  scenario: ScenarioConfig,
): SimulationConfig {
  const cfg = cloneConfig(baseConfig);
  cfg.environment_update_frequency = scenario.environment_update_frequency;
  cfg.mutation_rate = scenario.mutation_rate;
  cfg.num_steps = scenario.steps_per_run;
  cfg.environment_volatility = scenario.environment_volatility;
  cfg.catastrophe_frequency = scenario.catastrophe_frequency;
  if (scenario.truth_bins !== null) {
    cfg.perception.truth_bins = scenario.truth_bins;
  }
  return cfg;
}

/** Deterministic SHA-256 derived seed matching Python's `derive_run_seed`. */
export function deriveRunSeed(scenarioName: string, runId: number): number {
  const digest = sha256Hex(`${scenarioName}:${runId}`);
  return Number.parseInt(digest.slice(0, 8), 16) >>> 0;
}

export function aggregateScenarioRuns(
  baseConfig: SimulationConfig,
  scenario: ScenarioConfig,
  multi: MultiRunResults,
  seeds: readonly number[],
  engine: string,
  stepsPerSecond: number,
): ScenarioResult {
  const scenarioCfg = generateConfigForScenario(baseConfig, scenario);
  const rules = buildRules(scenarioCfg, 0);
  const purity = truthBinPurity(rules);
  const impureFrac = purity.length > 0 ? purity.filter((b) => !b.isPure).length / purity.length : 0;

  const runs: ScenarioRunEntry[] = [];
  const nonExtinctShares: number[] = [];
  let truthDom = 0;
  let uiDom = 0;
  let extinctCount = 0;

  for (let i = 0; i < multi.truthPopulations.length; i++) {
    const tPop = multi.truthPopulations[i]!;
    const iPop = multi.interfacePopulations[i]!;
    const total = tPop + iPop;
    const extinct = multi.extinctionRates[i]!;
    const conv = multi.convergenceSteps[i]!;

    if (!extinct && total > 0) {
      nonExtinctShares.push((tPop / total) * 100);
    }
    if (tPop > iPop) truthDom++;
    else if (iPop > tPop) uiDom++;
    if (extinct) extinctCount++;

    runs.push({
      runId: i,
      seed: seeds[i] ?? deriveRunSeed(scenario.name, i),
      truthPopulation: tPop,
      uiPopulation: iPop,
      totalPopulation: total,
      extinction: extinct,
      convergenceSteps: conv,
      truthDominates: tPop > iPop,
      uiDominates: iPop > tPop,
    });
  }

  const baselinePct = neutralTruthSharePct(scenarioCfg);
  const truthMeanShare = nonExtinctShares.length > 0 ? sampleMean(nonExtinctShares) : 0;
  let statSig = false;
  let pVal = 1.0;
  let effSize = 0.0;
  let truthBelowBaseline = false;
  let pBelowBaseline = 1.0;

  if (multi.truthPopulations.length >= MIN_SAMPLES) {
    const validator = new StatisticalValidator();
    const dom = validator.analyzeDominance(multi.truthPopulations, multi.interfacePopulations);
    statSig = dom.significant;
    pVal = dom.p_value;
    effSize = dom.effect_size;

    if (nonExtinctShares.length >= MIN_SAMPLES && baselinePct > 0 && baselinePct < 100) {
      const check = validator.shareBelowBaseline(nonExtinctShares, baselinePct);
      truthBelowBaseline = check.significantly_below;
      pBelowBaseline = check.p_below_baseline;
    }
  }

  const truthMean = sampleMean(multi.truthPopulations);
  const uiMean = sampleMean(multi.interfacePopulations);
  const nRuns = Math.max(1, runs.length);

  return {
    scenario,
    runs,
    engine,
    stepsPerSecond,
    aggregated: {
      truth_mean_population: truthMean,
      ui_mean_population: uiMean,
      truth_std_population: sampleStd(multi.truthPopulations, 0),
      ui_std_population: sampleStd(multi.interfacePopulations, 0),
      truth_mean_share_pct: truthMeanShare,
      neutral_truth_baseline_pct: baselinePct,
      p_below_baseline: pBelowBaseline,
      truth_below_baseline: truthBelowBaseline,
      truth_dominance_rate: truthDom / nRuns,
      ui_dominance_rate: uiDom / nRuns,
      extinction_rate: extinctCount / nRuns,
      avg_convergence_steps: sampleMean(multi.convergenceSteps),
      statistical_significance: statSig,
      p_value: pVal,
      effect_size: effSize,
      ui_advantage: uiMean - truthMean,
      supports_hoffman: statSig && effSize < -0.2 && truthBelowBaseline,
      impure_bin_fraction: impureFrac,
    },
  };
}

/** Fail-closed allocation-aware critical point detector matching scenario_tester.py. */
export function analyzeCriticalPoint(
  results: readonly ScenarioResult[],
  parameterName: string,
  parameterValues: readonly number[],
): CriticalPointAnalysis {
  const uiAdvantages = results.map((r) => r.aggregated.ui_advantage);
  const pValues = results.map((r) => r.aggregated.p_value);
  const effectSizes = results.map((r) => r.aggregated.effect_size);
  const uiDominanceRates = results.map((r) => r.aggregated.ui_dominance_rate);
  const belowBaselines = results.map((r) => r.aggregated.truth_below_baseline);

  let criticalIndex: number | null = null;
  for (let i = 0; i < results.length; i++) {
    if (uiAdvantages[i]! > 5 && pValues[i]! < 0.05 && belowBaselines[i] === true) {
      criticalIndex = i;
      break;
    }
  }

  return {
    parameterName,
    parameterValues: [...parameterValues],
    uiAdvantages,
    uiDominanceRates,
    pValues,
    effectSizes,
    criticalIndex,
    criticalValue: criticalIndex !== null ? (parameterValues[criticalIndex] ?? null) : null,
    hoffmanThresholdFound: criticalIndex !== null,
  };
}

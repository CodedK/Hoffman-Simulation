import type { ScenarioResult } from "@/analysis/scenarios";
import {
  type ComprehensiveAnalysis,
  type MultiRunResults,
  toStrictJson,
} from "@/analysis/statistics";
import type { SimulationConfig } from "@/engine/types";

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function csvCell(val: unknown): string {
  const str = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportStatisticalJson(
  config: SimulationConfig,
  analysis: ComprehensiveAnalysis,
  results: MultiRunResults,
): void {
  const payload = {
    generated_at: new Date().toISOString(),
    config,
    analysis,
    per_run: results.truthPopulations.map((t, i) => ({
      run: i + 1,
      truth_population: t,
      ui_population: results.uiPopulations[i] ?? 0,
      evolving_ui_population: results.evolvingUiPopulations[i] ?? 0,
      interface_population: results.interfacePopulations[i] ?? 0,
      truth_share_pct: results.truthShares[i] ?? 0,
      extinction: results.extinctionRates[i] ?? false,
      convergence_steps: results.convergenceSteps[i] ?? 0,
      evolving_recall: results.evolvingRecalls[i] ?? null,
    })),
  };
  downloadTextFile(
    `hoffman-statistical-${Date.now()}.json`,
    toStrictJson(payload, 2),
    "application/json",
  );
}

export function exportStatisticalCsv(results: MultiRunResults): void {
  const header = [
    "run",
    "truth_pop",
    "ui_pop",
    "evolving_ui_pop",
    "interface_pop",
    "truth_share_pct",
    "extinction",
    "convergence_steps",
    "evolving_recall",
  ];
  const rows = results.truthPopulations.map((t, i) =>
    [
      i + 1,
      t,
      results.uiPopulations[i] ?? 0,
      results.evolvingUiPopulations[i] ?? 0,
      results.interfacePopulations[i] ?? 0,
      (results.truthShares[i] ?? 0).toFixed(4),
      results.extinctionRates[i] ?? false,
      results.convergenceSteps[i] ?? 0,
      results.evolvingRecalls[i] !== null && results.evolvingRecalls[i] !== undefined
        ? results.evolvingRecalls[i]!.toFixed(4)
        : "",
    ]
      .map(csvCell)
      .join(","),
  );
  downloadTextFile(
    `hoffman-statistical-${Date.now()}.csv`,
    [header.join(","), ...rows].join("\n"),
    "text/csv;charset=utf-8",
  );
}

export function exportStatisticalMarkdown(
  config: SimulationConfig,
  analysis: ComprehensiveAnalysis,
): void {
  const dom = analysis.population_dominance;
  const tvb = analysis.truth_vs_baseline;
  const v = analysis.hoffman_verdict;
  const md = [
    "# Hoffman Fitness-Beats-Truth Statistical Report",
    "",
    `- Generated: ${new Date().toISOString()}`,
    `- Sample size: ${analysis.sample_size} runs (${tvb.non_extinct_runs} non-extinct)`,
    `- Engine: ${analysis.engine ?? "SoA Engine"}${analysis.steps_per_second ? ` (${Math.round(analysis.steps_per_second).toLocaleString()} steps/sec)` : ""}`,
    `- Good bands: ${JSON.stringify(config.payoff.good_bands)}`,
    `- Perception: truth_bins=${config.perception.truth_bins}, truth_cost=${config.perception.truth_cost}, ui_cost=${config.perception.ui_cost}`,
    "",
    "## Allocation-Aware Verdict",
    "",
    `**${v.support_level}** (${v.confidence}, d = ${v.effect_size.toFixed(3)})`,
    "",
    v.conclusion,
    "",
    "## Summary Metrics",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Truth population mean (SD) | ${analysis.descriptive.truth_pop_mean.toFixed(2)} (${analysis.descriptive.truth_pop_std.toFixed(2)}) |`,
    `| Interface population mean (SD) | ${analysis.descriptive.interface_pop_mean.toFixed(2)} (${analysis.descriptive.interface_pop_std.toFixed(2)}) |`,
    `| Truth mean share vs neutral baseline | ${tvb.mean_share_pct.toFixed(2)}% vs ${tvb.baseline_share_pct.toFixed(2)}% (p_below = ${tvb.p_below_baseline.toExponential(2)}) |`,
    `| Paired t-test p-value | ${dom.p_value.toExponential(3)} |`,
    `| Cohen's d | ${dom.effect_size.toFixed(3)} |`,
    `| 95% CI (Truth minus Interface) | [${dom.confidence_interval[0].toFixed(2)}, ${dom.confidence_interval[1].toFixed(2)}] |`,
    `| Vovk-Sellke MPR bound | ${dom.bayes_factor_bound.toExponential(2)} |`,
    `| Post-hoc observed power | ${dom.power.toFixed(4)} |`,
    `| Extinction rate | ${(analysis.descriptive.extinction_rate * 100).toFixed(1)}% |`,
    "",
  ].join("\n");

  downloadTextFile(`hoffman-report-${Date.now()}.md`, md, "text/markdown;charset=utf-8");
}

export function exportScenariosCsv(results: readonly ScenarioResult[], prefix: string): void {
  const header = [
    "scenario_name",
    "truth_bins",
    "env_volatility",
    "env_update_freq",
    "mutation_rate",
    "truth_mean_pop",
    "ui_mean_pop",
    "truth_mean_share_pct",
    "neutral_baseline_pct",
    "impure_bin_pct",
    "ui_advantage",
    "p_value",
    "effect_size",
    "supports_hoffman",
    "extinction_rate",
  ];
  const rows = results.map((r) =>
    [
      r.scenario.name,
      r.scenario.truth_bins ?? "",
      r.scenario.environment_volatility,
      r.scenario.environment_update_frequency,
      r.scenario.mutation_rate,
      r.aggregated.truth_mean_population.toFixed(2),
      r.aggregated.ui_mean_population.toFixed(2),
      r.aggregated.truth_mean_share_pct.toFixed(2),
      r.aggregated.neutral_truth_baseline_pct.toFixed(2),
      (r.aggregated.impure_bin_fraction * 100).toFixed(1),
      r.aggregated.ui_advantage.toFixed(2),
      r.aggregated.p_value.toExponential(3),
      r.aggregated.effect_size.toFixed(3),
      r.aggregated.supports_hoffman,
      r.aggregated.extinction_rate.toFixed(3),
    ]
      .map(csvCell)
      .join(","),
  );
  downloadTextFile(
    `${prefix}-${Date.now()}.csv`,
    [header.join(","), ...rows].join("\n"),
    "text/csv;charset=utf-8",
  );
}

export function exportScenariosJson(results: readonly ScenarioResult[], prefix: string): void {
  downloadTextFile(
    `${prefix}-${Date.now()}.json`,
    toStrictJson({ generated_at: new Date().toISOString(), scenarios: results }, 2),
    "application/json",
  );
}

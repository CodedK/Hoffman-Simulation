import {
  type ComprehensiveAnalysis,
  type MultiRunResults,
  analyzeMultiRunResults,
} from "@/analysis/statistics";
import type { BatchProgress, ComputeBackendChoice } from "@/compute/types";
import { runBatchSimulations } from "@/compute/webgpu/webgpuEngine";
import { cloneConfig } from "@/engine/config";
import { REGIME_PRESETS, getPresetById } from "@/engine/presets";
import type { SimulationConfig } from "@/engine/types";
import {
  exportStatisticalCsv,
  exportStatisticalJson,
  exportStatisticalMarkdown,
} from "@/features/export/exporters";
import { useLabStore } from "@/store/labStore";
import {
  CheckCircle,
  DownloadSimple,
  FileCsv,
  FileText,
  Flask,
  Play,
  Stop,
  WarningCircle,
} from "@phosphor-icons/react";
import { useRef, useState } from "react";

export function StatisticalLabView() {
  const activeConfig = useLabStore((s) => s.config);
  const computeCaps = useLabStore((s) => s.computeCaps);

  const [sourcePreset, setSourcePreset] = useState<string>("active");
  const [nRuns, setNRuns] = useState(20);
  const [steps, setSteps] = useState(1000);
  const [baseSeed, setBaseSeed] = useState(12345);
  const [backend, setBackend] = useState<ComputeBackendChoice>("auto");

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<ComprehensiveAnalysis | null>(null);
  const [rawResults, setRawResults] = useState<MultiRunResults | null>(null);
  const [ranConfig, setRanConfig] = useState<SimulationConfig | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const startBatch = async () => {
    setError(null);
    setRunning(true);
    setProgress(null);

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const cfg =
        sourcePreset === "active"
          ? cloneConfig(activeConfig)
          : getPresetById(sourcePreset).buildConfig(baseSeed);
      cfg.num_steps = steps;
      const seeds = Array.from({ length: nRuns }, (_, i) => baseSeed + i);

      const batch = await runBatchSimulations({
        config: cfg,
        seeds,
        steps,
        backend,
        signal: ac.signal,
        onProgress: (p) => setProgress(p),
      });

      const report = analyzeMultiRunResults(cfg, batch.results, {
        engine: batch.engine,
        stepsPerSecond: batch.stepsPerSecond,
      });

      setRanConfig(cfg);
      setRawResults(batch.results);
      setAnalysis(report);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const cancelBatch = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {/* Header + Controls */}
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 md:flex-row md:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Statistical Validation Lab
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Multi-seed paired t-tests, Cohen&apos;s d, Vovk-Sellke MPR, and allocation-aware neutral
            baseline verification running natively across Web Workers or WebGPU.
          </p>
        </div>

        {analysis && rawResults && ranConfig && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportStatisticalJson(ranConfig, analysis, rawResults)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] px-3 text-xs text-zinc-200 hover:border-white/20"
            >
              <DownloadSimple size={14} />
              <span>JSON</span>
            </button>
            <button
              type="button"
              onClick={() => exportStatisticalCsv(rawResults)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] px-3 text-xs text-zinc-200 hover:border-white/20"
            >
              <FileCsv size={14} />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => exportStatisticalMarkdown(ranConfig, analysis)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] px-3 text-xs text-zinc-200 hover:border-white/20"
            >
              <FileText size={14} />
              <span>Markdown</span>
            </button>
          </div>
        )}
      </div>

      {/* Run Configuration Bar */}
      <div className="hairline-panel grid grid-cols-1 gap-4 rounded-xl p-4 sm:grid-cols-2 lg:grid-cols-6">
        <label className="space-y-1.5 text-xs lg:col-span-2">
          <span className="text-zinc-400">Configuration Source</span>
          <select
            aria-label="Configuration source"
            value={sourcePreset}
            onChange={(e) => setSourcePreset(e.target.value)}
            className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 text-xs text-zinc-100"
          >
            <option value="active">Active Live Lab Config</option>
            {REGIME_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="text-zinc-400">Seeds (Runs)</span>
          <input
            type="number"
            min={2}
            max={500}
            value={nRuns}
            onChange={(e) => setNRuns(Math.max(2, Math.min(500, Number(e.target.value) || 2)))}
            className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 font-mono text-xs text-zinc-100 tabular-nums"
          />
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="text-zinc-400">Steps / Run</span>
          <input
            type="number"
            min={100}
            max={20000}
            step={100}
            value={steps}
            onChange={(e) =>
              setSteps(Math.max(100, Math.min(20000, Number(e.target.value) || 500)))
            }
            className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 font-mono text-xs text-zinc-100 tabular-nums"
          />
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="text-zinc-400">Compute Engine</span>
          <select
            aria-label="Compute backend"
            value={backend}
            onChange={(e) => setBackend(e.target.value as ComputeBackendChoice)}
            className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 text-xs text-zinc-100"
          >
            <option value="auto">
              Auto ({computeCaps?.webgpuAvailable ? "WebGPU + Workers" : "Worker Pool"})
            </option>
            <option value="workers">Worker Pool ({computeCaps?.workerThreads ?? 4} threads)</option>
            <option value="webgpu" disabled={!computeCaps?.webgpuAvailable}>
              WebGPU Compute {computeCaps?.webgpuAvailable ? "" : "(Unavailable)"}
            </option>
          </select>
        </label>

        <div className="flex items-end gap-2">
          <label className="w-20 space-y-1.5 text-xs">
            <span className="text-zinc-400">Seed</span>
            <input
              type="number"
              value={baseSeed}
              onChange={(e) => setBaseSeed(Number(e.target.value) || 0)}
              className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2 font-mono text-xs text-zinc-100 tabular-nums"
            />
          </label>
          {running ? (
            <button
              type="button"
              onClick={cancelBatch}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Stop size={14} weight="fill" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="run-statistical-btn"
              onClick={startBatch}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2DD4BF] px-3 text-xs font-semibold text-[#042F2E] hover:bg-[#5EEAD4]"
            >
              <Play size={14} weight="fill" />
              <span>Run</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Progress */}
      {running && (
        <div className="hairline-panel space-y-2 rounded-xl p-4">
          <div className="flex items-center justify-between font-mono text-xs tabular-nums">
            <span className="text-zinc-300">
              {progress?.backendLabel ?? "Starting workers"}: {progress?.completed ?? 0} /{" "}
              {progress?.total ?? nRuns} runs
            </span>
            {progress && (
              <span className="text-[#2DD4BF]">
                {Math.round(progress.stepsPerSecond).toLocaleString()} steps/sec
              </span>
            )}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
            <div
              className="h-full bg-[#2DD4BF] transition-all duration-150"
              style={{
                width: `${progress ? Math.round((progress.completed / progress.total) * 100) : 5}%`,
              }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
          {error}
        </div>
      )}

      {!analysis && !running && (
        <div className="hairline-panel flex flex-col items-center justify-center rounded-xl py-16 text-center">
          <Flask size={28} className="text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-200">Ready for multi-seed inference</p>
          <p className="mt-1 max-w-md text-xs text-zinc-400">
            Run 20 or more independent seeds to evaluate Hoffman&apos;s Fitness-Beats-Truth theorem
            with two-gate allocation-aware statistical validation.
          </p>
        </div>
      )}

      {analysis && rawResults && (
        <div data-testid="statistical-results" className="space-y-6">
          {/* Two-Gate Allocation-Aware Verdict */}
          <div
            className={`rounded-xl border p-4 ${
              analysis.hoffman_verdict.supports_hoffman === true
                ? "border-[#2DD4BF]/40 bg-[#2DD4BF]/8 text-[#CCFBF1]"
                : analysis.hoffman_verdict.supports_hoffman === false
                  ? "border-amber-400/40 bg-amber-400/10 text-amber-100"
                  : "border-white/12 bg-white/[0.03] text-zinc-200"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {analysis.hoffman_verdict.supports_hoffman === true ? (
                  <CheckCircle size={18} />
                ) : (
                  <WarningCircle size={18} />
                )}
                <span className="font-mono text-xs font-semibold tracking-wide">
                  VERDICT: {analysis.hoffman_verdict.support_level}
                </span>
                <span className="font-mono text-xs opacity-80">
                  ({analysis.hoffman_verdict.confidence})
                </span>
              </div>
              <div className="font-mono text-[11px] opacity-80 tabular-nums">
                {analysis.engine}
                {analysis.steps_per_second
                  ? ` | ${Math.round(analysis.steps_per_second).toLocaleString()} steps/sec`
                  : ""}
              </div>
            </div>
            <p className="mt-2 text-xs leading-relaxed opacity-90">
              {analysis.hoffman_verdict.conclusion}
            </p>
          </div>

          {/* Primary KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              {
                label: "Truth Share vs Baseline",
                value: `${analysis.truth_vs_baseline.mean_share_pct.toFixed(1)}%`,
                sub: `baseline ${analysis.truth_vs_baseline.baseline_share_pct.toFixed(1)}%`,
              },
              {
                label: "Paired p-value",
                value:
                  analysis.population_dominance.p_value < 0.001
                    ? analysis.population_dominance.p_value.toExponential(2)
                    : analysis.population_dominance.p_value.toFixed(4),
                sub: analysis.population_dominance.significant
                  ? "significant (p < 0.05)"
                  : "not significant",
              },
              {
                label: "Cohen's d",
                value: analysis.population_dominance.effect_size.toFixed(2),
                sub: "negative = interface leads",
              },
              {
                label: "Vovk-Sellke MPR",
                value:
                  analysis.population_dominance.bayes_factor_bound > 1e5
                    ? analysis.population_dominance.bayes_factor_bound.toExponential(1)
                    : analysis.population_dominance.bayes_factor_bound.toFixed(2),
                sub: "max Bayes factor bound",
              },
              {
                label: "Valid Runs",
                value: `${analysis.truth_vs_baseline.non_extinct_runs}/${analysis.sample_size}`,
                sub: `power ${analysis.power_analysis.population.toFixed(2)}`,
              },
            ].map((kpi) => (
              <div key={kpi.label} className="hairline-panel rounded-xl p-3.5">
                <div className="text-[11px] text-zinc-400">{kpi.label}</div>
                <div className="mt-1 font-mono text-lg font-semibold text-zinc-100 tabular-nums">
                  {kpi.value}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-zinc-400 tabular-nums">
                  {kpi.sub}
                </div>
              </div>
            ))}
          </div>

          {/* Per-Seed Truth Share Strip Plot vs Neutral Baseline */}
          <div className="hairline-panel space-y-3 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-200">
                Per-Seed Final Truth Share vs Neutral Starting Baseline
              </span>
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                95% CI (Truth minus Interface): [
                {analysis.population_dominance.confidence_interval[0].toFixed(1)},{" "}
                {analysis.population_dominance.confidence_interval[1].toFixed(1)}]
              </span>
            </div>

            <div className="relative h-24 w-full rounded-lg border border-white/8 bg-[#09090B] px-4 py-3">
              {/* Baseline vertical marker */}
              <div
                style={{ left: `${analysis.truth_vs_baseline.baseline_share_pct}%` }}
                className="absolute top-0 bottom-0 w-px border-l border-dashed border-amber-400/70"
              >
                <span className="absolute top-1 left-1.5 whitespace-nowrap font-mono text-[10px] text-amber-300">
                  Neutral {analysis.truth_vs_baseline.baseline_share_pct.toFixed(1)}%
                </span>
              </div>

              {/* Mean marker */}
              <div
                style={{ left: `${analysis.truth_vs_baseline.mean_share_pct}%` }}
                className="absolute top-0 bottom-0 w-0.5 bg-[#2DD4BF]"
              />

              {/* Individual run dots */}
              {rawResults.truthShares.map((share, idx) => {
                const runSeed = baseSeed + idx;
                const extinct = rawResults.extinctionRates[idx];
                const jitterY = 24 + ((idx * 37) % 52);
                return (
                  <div
                    key={`dot-seed-${runSeed}`}
                    title={`Run ${idx + 1}: truth=${rawResults.truthPopulations[idx]}, interface=${rawResults.interfacePopulations[idx]}, share=${share.toFixed(1)}%${extinct ? " (extinct)" : ""}`}
                    style={{ left: `${Math.max(0.5, Math.min(99.5, share))}%`, top: `${jitterY}%` }}
                    className={`absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-[#09090B] ${
                      extinct ? "bg-rose-500/80" : "bg-[#56B4E9]"
                    }`}
                  />
                );
              })}

              <div className="absolute right-2 bottom-1 left-2 flex justify-between font-mono text-[10px] text-zinc-400">
                <span>0% Truth</span>
                <span>50%</span>
                <span>100% Truth</span>
              </div>
            </div>
          </div>

          {/* Per-Run Breakdown Table */}
          <div className="hairline-panel overflow-hidden rounded-xl">
            <div className="border-b border-white/8 px-4 py-2.5 text-xs font-medium text-zinc-300">
              Per-Seed Outcomes (showing up to 30 runs)
            </div>
            <section
              // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 keyboard-scrollable table region
              tabIndex={0}
              aria-label="Per-seed outcomes table"
              className="overflow-x-auto focus:outline-none focus-visible:ring-1 focus-visible:ring-[#2DD4BF]"
            >
              <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-white/8 text-[11px] text-zinc-400">
                    <th className="px-4 py-2 font-medium">Run</th>
                    <th className="px-3 py-2 text-right font-medium text-[#56B4E9]">Truth</th>
                    <th className="px-3 py-2 text-right font-medium text-[#E69F00]">Static UI</th>
                    <th className="px-3 py-2 text-right font-medium text-[#009E73]">Evolving UI</th>
                    <th className="px-3 py-2 text-right font-medium">Truth Share</th>
                    <th className="px-3 py-2 text-right font-medium">Evo Recall</th>
                    <th className="px-4 py-2 text-right font-medium">Steps</th>
                  </tr>
                </thead>
                <tbody>
                  {rawResults.truthPopulations.slice(0, 30).map((tPop, idx) => {
                    const runSeed = baseSeed + idx;
                    return (
                      <tr
                        key={`run-seed-${runSeed}`}
                        className="border-b border-white/[0.04] last:border-b-0"
                      >
                        <td className="px-4 py-1.5 text-zinc-400">#{idx + 1}</td>
                        <td className="px-3 py-1.5 text-right text-zinc-100">{tPop}</td>
                        <td className="px-3 py-1.5 text-right text-zinc-300">
                          {rawResults.uiPopulations[idx]}
                        </td>
                        <td className="px-3 py-1.5 text-right text-zinc-300">
                          {rawResults.evolvingUiPopulations[idx]}
                        </td>
                        <td className="px-3 py-1.5 text-right text-zinc-200">
                          {rawResults.extinctionRates[idx]
                            ? "extinct"
                            : `${rawResults.truthShares[idx]!.toFixed(1)}%`}
                        </td>
                        <td className="px-3 py-1.5 text-right text-zinc-400">
                          {rawResults.evolvingRecalls[idx] !== null &&
                          rawResults.evolvingRecalls[idx] !== undefined
                            ? `${(rawResults.evolvingRecalls[idx]! * 100).toFixed(0)}%`
                            : "n/a"}
                        </td>
                        <td className="px-4 py-1.5 text-right text-zinc-400">
                          {rawResults.convergenceSteps[idx]!.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

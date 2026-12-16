import {
  type CriticalPointAnalysis,
  type ScenarioConfig,
  type ScenarioResult,
  aggregateScenarioRuns,
  analyzeCriticalPoint,
  createCapacitySweepScenarios,
  createPredefinedScenarios,
  deriveRunSeed,
  generateConfigForScenario,
} from "@/analysis/scenarios";
import { runBatchSimulations } from "@/compute/webgpu/webgpuEngine";
import { exportScenariosCsv, exportScenariosJson } from "@/features/export/exporters";
import { useLabStore } from "@/store/labStore";
import {
  ArrowUpRight,
  ChartLineUp,
  DownloadSimple,
  FileCsv,
  Play,
  Stop,
} from "@phosphor-icons/react";
import { useRef, useState } from "react";

type SweepSuiteMode = "capacity" | "volatility";

export function SweepsLabView() {
  const baseConfig = useLabStore((s) => s.config);
  const applyConfig = useLabStore((s) => s.applyConfig);

  const [mode, setMode] = useState<SweepSuiteMode>("capacity");
  const [runsPerPoint, setRunsPerPoint] = useState(6);
  const [stepsPerRun, setStepsPerRun] = useState(1000);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [results, setResults] = useState<ScenarioResult[]>([]);
  const [critical, setCritical] = useState<CriticalPointAnalysis | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runSuite = async () => {
    setRunning(true);
    setResults([]);
    setCritical(null);
    const ac = new AbortController();
    abortRef.current = ac;

    const scenarios: ScenarioConfig[] =
      mode === "capacity"
        ? createCapacitySweepScenarios([2, 4, 8, 16, 32, 64], runsPerPoint, stepsPerRun)
        : createPredefinedScenarios(runsPerPoint, stepsPerRun);

    const collected: ScenarioResult[] = [];
    try {
      for (let i = 0; i < scenarios.length; i++) {
        if (ac.signal.aborted) break;
        const sc = scenarios[i]!;
        setStatusMsg(`Running ${i + 1}/${scenarios.length}: ${sc.name}`);
        const cfg = generateConfigForScenario(baseConfig, sc);
        const seeds = Array.from({ length: sc.runs_per_scenario }, (_, r) =>
          deriveRunSeed(sc.name, r),
        );
        const batch = await runBatchSimulations({
          config: cfg,
          seeds,
          steps: sc.steps_per_run,
          signal: ac.signal,
        });
        const agg = aggregateScenarioRuns(
          baseConfig,
          sc,
          batch.results,
          seeds,
          batch.engine,
          batch.stepsPerSecond,
        );
        collected.push(agg);
        setResults([...collected]);
      }

      if (collected.length > 0 && !ac.signal.aborted) {
        const paramName = mode === "capacity" ? "truth_bins" : "environment_volatility";
        const paramValues = collected.map((r) =>
          mode === "capacity" ? (r.scenario.truth_bins ?? 8) : r.scenario.environment_volatility,
        );
        setCritical(analyzeCriticalPoint(collected, paramName, paramValues));
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setStatusMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const openScenarioInLiveLab = (sc: ScenarioConfig) => {
    const cfg = generateConfigForScenario(baseConfig, sc);
    cfg.seed = deriveRunSeed(sc.name, 0);
    applyConfig(cfg, true);
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 md:flex-row md:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Capacity Pareto &amp; Volatility Sweeps
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Sweep perceptual bin capacity (2 to 64 bins) or environmental chaos to map phase
            transitions. Click any scenario point to launch it directly in Live Lab.
          </p>
        </div>

        {results.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportScenariosJson(results, `hoffman-${mode}-sweep`)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] px-3 text-xs text-zinc-200 hover:border-white/20"
            >
              <DownloadSimple size={14} />
              <span>JSON</span>
            </button>
            <button
              type="button"
              onClick={() => exportScenariosCsv(results, `hoffman-${mode}-sweep`)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-[#18181D] px-3 text-xs text-zinc-200 hover:border-white/20"
            >
              <FileCsv size={14} />
              <span>CSV</span>
            </button>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="hairline-panel flex flex-wrap items-end gap-4 rounded-xl p-4">
        <div className="space-y-1.5 text-xs">
          <span className="text-zinc-400">Sweep Suite</span>
          <div className="flex rounded-lg border border-white/10 bg-[#0C0C0F] p-1">
            <button
              type="button"
              onClick={() => setMode("capacity")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                mode === "capacity"
                  ? "bg-[#2DD4BF]/15 text-[#2DD4BF]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Perceptual Capacity (2..64 bins)
            </button>
            <button
              type="button"
              onClick={() => setMode("volatility")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                mode === "volatility"
                  ? "bg-[#2DD4BF]/15 text-[#2DD4BF]"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Volatility Suite (8 levels)
            </button>
          </div>
        </div>

        <label className="w-28 space-y-1.5 text-xs">
          <span className="text-zinc-400">Runs / Point</span>
          <input
            type="number"
            min={2}
            max={60}
            value={runsPerPoint}
            onChange={(e) =>
              setRunsPerPoint(Math.max(2, Math.min(60, Number(e.target.value) || 4)))
            }
            className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 font-mono text-xs text-zinc-100 tabular-nums"
          />
        </label>

        <label className="w-32 space-y-1.5 text-xs">
          <span className="text-zinc-400">Steps / Run</span>
          <input
            type="number"
            min={200}
            max={10000}
            step={200}
            value={stepsPerRun}
            onChange={(e) =>
              setStepsPerRun(Math.max(200, Math.min(10000, Number(e.target.value) || 1000)))
            }
            className="h-9 w-full rounded-lg border border-white/10 bg-[#18181D] px-2.5 font-mono text-xs text-zinc-100 tabular-nums"
          />
        </label>

        <div className="ml-auto flex items-center gap-3">
          {running && <span className="font-mono text-xs text-[#2DD4BF]">{statusMsg}</span>}
          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 text-xs font-semibold text-rose-200"
            >
              <Stop size={14} weight="fill" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="run-sweep-btn"
              onClick={runSuite}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2DD4BF] px-4 text-xs font-semibold text-[#042F2E] hover:bg-[#5EEAD4]"
            >
              <Play size={14} weight="fill" />
              <span>Run Sweep</span>
            </button>
          )}
        </div>
      </div>

      {results.length === 0 && !running && (
        <div className="hairline-panel flex flex-col items-center justify-center rounded-xl py-16 text-center">
          <ChartLineUp size={28} className="text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-200">No sweep executed yet</p>
          <p className="mt-1 max-w-md text-xs text-zinc-400">
            Execute the Perceptual Capacity sweep to observe how bin impurity drops as truth_bins
            scales from 2 to 64, or map dominance across all 8 environmental volatility regimes.
          </p>
        </div>
      )}

      {critical && (
        <div className="hairline-panel flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-xs">
          <span className="font-medium text-zinc-200">
            Allocation-Aware Critical Transition ({critical.parameterName}):
          </span>
          <span className="font-mono text-[#2DD4BF] tabular-nums">
            {critical.hoffmanThresholdFound && critical.criticalValue !== null
              ? `Detected at ${critical.parameterName} = ${critical.criticalValue}`
              : "No allocation-aware FBT threshold crossed in tested range"}
          </span>
        </div>
      )}

      {/* Visual Pareto / Sweep Curve (clickable points -> Live Lab) */}
      {results.length > 0 && (
        <div data-testid="sweep-results" className="space-y-5">
          <div className="hairline-panel rounded-xl p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-200">
                {mode === "capacity"
                  ? "Truth Survival Share vs Perceptual Capacity (click any column to inspect in Live Lab)"
                  : "Truth Share vs Environmental Volatility"}
              </span>
              <div className="flex items-center gap-4 font-mono text-[11px] text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#56B4E9]" />
                  Truth Share %
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-amber-400/75" />
                  Impure Bins %
                </span>
              </div>
            </div>

            <div
              className={`grid grid-cols-2 gap-2.5 sm:grid-cols-3 ${
                results.length <= 6 ? "md:grid-cols-6" : "md:grid-cols-4 lg:grid-cols-8"
              }`}
            >
              {results.map((r) => {
                const label =
                  mode === "capacity"
                    ? `${r.scenario.truth_bins} bins`
                    : r.scenario.name.replace("_", " ");
                const tShare = Math.min(100, Math.max(0, r.aggregated.truth_mean_share_pct));
                const impurePct = Math.round(r.aggregated.impure_bin_fraction * 100);
                return (
                  <button
                    key={r.scenario.name}
                    type="button"
                    onClick={() => openScenarioInLiveLab(r.scenario)}
                    className="group flex flex-col justify-between rounded-lg border border-white/8 bg-[#0C0C0F] p-2.5 text-left transition hover:border-[#2DD4BF]/50"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate font-mono text-zinc-200">{label}</span>
                      <ArrowUpRight
                        size={12}
                        className="shrink-0 text-zinc-400 transition group-hover:text-[#2DD4BF]"
                      />
                    </div>
                    <div className="my-3 flex h-24 items-end gap-2">
                      <div className="flex h-full flex-1 flex-col justify-end">
                        <div
                          style={{ height: `${Math.max(4, tShare)}%` }}
                          className="w-full rounded-t bg-[#56B4E9]"
                        />
                      </div>
                      <div className="flex h-full flex-1 flex-col justify-end">
                        <div
                          style={{ height: `${Math.max(4, impurePct)}%` }}
                          className="w-full rounded-t bg-amber-400/70"
                        />
                      </div>
                    </div>
                    <div className="space-y-0.5 font-mono text-[10px] tabular-nums">
                      <div className="text-[#56B4E9]">Truth {tShare.toFixed(1)}%</div>
                      <div className="text-amber-300/90">Impure {impurePct}%</div>
                      <div className="text-zinc-400">
                        {r.aggregated.supports_hoffman ? "FBT +" : "Neutral"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Summary Table */}
          <section
            // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 keyboard-scrollable table region
            tabIndex={0}
            aria-label="Scenario sweep summary table"
            className="hairline-panel overflow-x-auto rounded-xl focus:outline-none focus-visible:ring-1 focus-visible:ring-[#2DD4BF]"
          >
            <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
              <thead>
                <tr className="border-b border-white/8 text-[11px] text-zinc-400">
                  <th className="px-4 py-2.5 font-medium">Scenario</th>
                  <th className="px-3 py-2.5 text-right font-medium">Truth Pop</th>
                  <th className="px-3 py-2.5 text-right font-medium">Interface Pop</th>
                  <th className="px-3 py-2.5 text-right font-medium">Truth Share</th>
                  <th className="px-3 py-2.5 text-right font-medium">Impure Bins</th>
                  <th className="px-3 py-2.5 text-right font-medium">Cohen&apos;s d</th>
                  <th className="px-3 py-2.5 text-right font-medium">p-value</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr
                    key={r.scenario.name}
                    className="border-b border-white/[0.04] last:border-b-0"
                  >
                    <td className="px-4 py-2 font-sans text-zinc-200">{r.scenario.name}</td>
                    <td className="px-3 py-2 text-right text-[#56B4E9]">
                      {r.aggregated.truth_mean_population.toFixed(1)}
                    </td>
                    <td className="px-3 py-2 text-right text-[#E69F00]">
                      {r.aggregated.ui_mean_population.toFixed(1)}
                    </td>
                    <td className="px-3 py-2 text-right text-zinc-100">
                      {r.aggregated.truth_mean_share_pct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-amber-300">
                      {Math.round(r.aggregated.impure_bin_fraction * 100)}%
                    </td>
                    <td className="px-3 py-2 text-right text-zinc-300">
                      {r.aggregated.effect_size.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-right text-zinc-400">
                      {r.aggregated.p_value < 0.001
                        ? r.aggregated.p_value.toExponential(1)
                        : r.aggregated.p_value.toFixed(3)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => openScenarioInLiveLab(r.scenario)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#18181D] px-2 py-1 font-sans text-[11px] text-[#2DD4BF] hover:border-[#2DD4BF]/50"
                      >
                        <span>Inspect</span>
                        <ArrowUpRight size={11} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}

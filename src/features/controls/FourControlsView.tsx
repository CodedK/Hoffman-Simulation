import { truthBinPurity } from "@/analysis/explanation";
import { type ComprehensiveAnalysis, analyzeMultiRunResults } from "@/analysis/statistics";
import { runBatchSimulations } from "@/compute/webgpu/webgpuEngine";
import { REGIME_PRESETS, getPresetById } from "@/engine/presets";
import { buildRules } from "@/engine/snapshot";
import { useLabStore } from "@/store/labStore";
import { ArrowUpRight, Play, Stop } from "@phosphor-icons/react";
import { useRef, useState } from "react";

const FOUR_REGIME_IDS = [
  "non_monotone_default",
  "zero_cost_aliasing",
  "monotone_control",
  "two_species_evolution",
] as const;

interface PanelOutcome {
  readonly analysis: ComprehensiveAnalysis;
  readonly evolvingRecall: number | null;
}

export function FourControlsView() {
  const loadPreset = useLabStore((s) => s.loadPreset);
  const setActiveTab = useLabStore((s) => s.setActiveTab);

  const [runsPerRegime, setRunsPerRegime] = useState(8);
  const [running, setRunning] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, PanelOutcome>>({});
  const abortRef = useRef<AbortController | null>(null);

  const runAllFour = async () => {
    setRunning(true);
    setOutcomes({});
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      for (const id of FOUR_REGIME_IDS) {
        if (ac.signal.aborted) break;
        setActiveId(id);
        const preset = getPresetById(id);
        const steps = id === "two_species_evolution" ? 3000 : 1000;
        const cfg = preset.buildConfig(100);
        cfg.num_steps = steps;
        const seeds = Array.from({ length: runsPerRegime }, (_, i) => 100 + i);
        const batch = await runBatchSimulations({
          config: cfg,
          seeds,
          steps,
          signal: ac.signal,
        });
        const analysis = analyzeMultiRunResults(cfg, batch.results, {
          engine: batch.engine,
          stepsPerSecond: batch.stepsPerSecond,
        });
        const validRecalls = batch.results.evolvingRecalls.filter((r): r is number => r !== null);
        const evolvingRecall =
          validRecalls.length > 0
            ? validRecalls.reduce((a, b) => a + b, 0) / validRecalls.length
            : null;

        setOutcomes((prev) => ({ ...prev, [id]: { analysis, evolvingRecall } }));
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        console.error(err);
      }
    } finally {
      abortRef.current = null;
      setActiveId(null);
      setRunning(false);
    }
  };

  const launchInLive = (presetId: string) => {
    loadPreset(presetId, 42);
    setActiveTab("live");
  };

  const presets = FOUR_REGIME_IDS.map((id) => REGIME_PRESETS.find((p) => p.id === id)!);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 md:flex-row md:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Four-Regime Scientific Controls
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-zinc-400">
            Verify falsifiability side-by-side: isolate perceptual aliasing from metabolic cost,
            confirm truth stays competitive on the monotone negative control, and watch evolving
            interfaces discover fitness without an oracle.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span>Seeds</span>
            <input
              type="number"
              min={4}
              max={40}
              value={runsPerRegime}
              onChange={(e) =>
                setRunsPerRegime(Math.max(4, Math.min(40, Number(e.target.value) || 8)))
              }
              className="h-9 w-16 rounded-lg border border-white/10 bg-[#18181D] px-2 font-mono text-xs text-zinc-100 tabular-nums"
            />
          </label>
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
              data-testid="run-all-controls-btn"
              onClick={runAllFour}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2DD4BF] px-4 text-xs font-semibold text-[#042F2E] hover:bg-[#5EEAD4]"
            >
              <Play size={14} weight="fill" />
              <span>Run All 4 Regimes</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {presets.map((preset) => {
          const cfg = preset.buildConfig(42);
          const rules = buildRules(cfg, 0);
          const purity = truthBinPurity(rules);
          const impureCount = purity.filter((b) => !b.isPure).length;
          const outcome = outcomes[preset.id];
          const isActive = activeId === preset.id;

          return (
            <article
              key={preset.id}
              data-testid={`control-card-${preset.id}`}
              className="hairline-panel flex flex-col justify-between rounded-xl p-5"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
                    {preset.title}
                  </h2>
                  <button
                    type="button"
                    onClick={() => launchInLive(preset.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-[#18181D] px-2.5 py-1 text-[11px] font-medium text-[#2DD4BF] hover:border-[#2DD4BF]/50"
                  >
                    <span>Open Live</span>
                    <ArrowUpRight size={12} />
                  </button>
                </div>

                <p className="text-xs leading-relaxed text-zinc-400">{preset.hypothesis}</p>

                {/* Mini 0-255 Payoff vs Truth Bins strip */}
                <div className="space-y-1 pt-1">
                  <div className="relative h-2 w-full overflow-hidden rounded bg-[#09090B]">
                    {rules.goodBands.map(([lo, hi]) => (
                      <div
                        key={`${preset.id}-${lo}-${hi}`}
                        style={{
                          left: `${(lo / 255) * 100}%`,
                          width: `${((hi - lo + 1) / 256) * 100}%`,
                        }}
                        className="absolute top-0 bottom-0 bg-[#2DD4BF]/75"
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400 tabular-nums">
                    <span>
                      Impure bins: {impureCount}/{purity.length}
                    </span>
                    <span>
                      Cost: {cfg.perception.truth_cost.toFixed(1)} vs{" "}
                      {cfg.perception.ui_cost.toFixed(1)}
                    </span>
                    <span>Kinds: {cfg.initial_agent_types.join(", ")}</span>
                  </div>
                </div>
              </div>

              {/* Measured Result Area */}
              <div className="mt-4 border-t border-white/8 pt-3.5">
                {isActive && (
                  <div className="font-mono text-xs text-[#2DD4BF]">
                    Executing {runsPerRegime} parallel seeds...
                  </div>
                )}

                {!isActive && !outcome && (
                  <p className="text-[11px] text-zinc-400">Expected: {preset.expectedBehavior}</p>
                )}

                {outcome && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                      <span className="text-zinc-300">
                        Truth share:{" "}
                        <strong className="text-[#56B4E9]">
                          {outcome.analysis.truth_vs_baseline.mean_share_pct.toFixed(1)}%
                        </strong>{" "}
                        <span className="text-zinc-400">
                          (baseline{" "}
                          {outcome.analysis.truth_vs_baseline.baseline_share_pct.toFixed(0)}%)
                        </span>
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          outcome.analysis.hoffman_verdict.supports_hoffman === true
                            ? "bg-[#2DD4BF]/15 text-[#2DD4BF]"
                            : "bg-white/8 text-zinc-300"
                        }`}
                      >
                        {outcome.analysis.hoffman_verdict.support_level}
                      </span>
                    </div>

                    {outcome.evolvingRecall !== null && (
                      <div className="font-mono text-[11px] text-[#009E73] tabular-nums">
                        Evolving-UI mean band recall: {(outcome.evolvingRecall * 100).toFixed(1)}%
                      </div>
                    )}

                    <p className="text-[11px] leading-relaxed text-zinc-400">
                      {outcome.analysis.hoffman_verdict.conclusion}
                    </p>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

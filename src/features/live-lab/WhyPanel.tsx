import {
  STRATEGY_GUIDE,
  evolvingAlignment,
  exclusionOnset,
  fbtPreconditionPresent,
  fbtVerdict,
  perKindStats,
  populationTrend,
  truthBinPurity,
  winnerAttribution,
} from "@/analysis/explanation";
import {
  AGENT_TYPES_ORDERED,
  type AgentKind,
  type SimulationSnapshot,
  type StepMetrics,
} from "@/engine/types";
import {
  ArrowRight,
  BookOpenText,
  CaretDown,
  CaretUp,
  CheckCircle,
  Compass,
  CrownSimple,
  Info,
  WarningCircle,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";

interface WhyPanelProps {
  snapshot: SimulationSnapshot | null;
  history: readonly StepMetrics[];
  onLoadPreset?: (presetId: string) => void;
}

const KIND_META = {
  truth: { label: "Truth", color: "#56B4E9", shape: "circle" },
  ui: { label: "Static UI", color: "#E69F00", shape: "square" },
  evolving_ui: { label: "Evolving UI", color: "#009E73", shape: "triangle" },
} as const;

export function StrategyGlyph({ kind }: { kind: AgentKind }) {
  const { color, shape } = KIND_META[kind];
  if (shape === "circle") {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="shrink-0">
        <circle cx="5" cy="5" r="4" fill={color} />
      </svg>
    );
  }
  if (shape === "square") {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="shrink-0">
        <rect x="1.5" y="1.5" width="7" height="7" fill={color} />
      </svg>
    );
  }
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="shrink-0">
      <polygon points="5,1 9,8.5 1,8.5" fill={color} />
    </svg>
  );
}

export function WhyPanel({ snapshot, history, onLoadPreset }: WhyPanelProps) {
  const [guideOpen, setGuideOpen] = useState(false);
  const [focusedKind, setFocusedKind] = useState<AgentKind | null>(null);

  const computed = useMemo(() => {
    if (!snapshot) return null;
    const verdict = fbtVerdict(snapshot, history);
    const winner = winnerAttribution(snapshot, history);
    const purity = truthBinPurity(snapshot.rules);
    const impureCount = purity.filter((b) => !b.isPure).length;
    const precond = fbtPreconditionPresent(snapshot.rules);
    const stats = perKindStats(snapshot);
    const trends = {
      truth: populationTrend(history, "truth"),
      ui: populationTrend(history, "ui"),
      evolving_ui: populationTrend(history, "evolving_ui"),
    };
    const evoAlign = evolvingAlignment(snapshot);
    const truthExtinctAt = exclusionOnset(history, "truth");
    return {
      verdict,
      winner,
      purity,
      impureCount,
      precond,
      stats,
      trends,
      evoAlign,
      truthExtinctAt,
    };
  }, [snapshot, history]);

  if (!snapshot || !computed) {
    return (
      <div className="p-4 text-xs text-zinc-400">Initializing causal observer telemetry...</div>
    );
  }

  const { verdict, winner, purity, impureCount, precond, stats, trends, evoAlign, truthExtinctAt } =
    computed;

  const verdictStyle =
    verdict.status === "supports_fbt"
      ? "border-[#2DD4BF]/35 bg-[#2DD4BF]/8 text-[#CCFBF1]"
      : verdict.status === "control_precondition_absent"
        ? "border-sky-400/35 bg-sky-400/8 text-sky-100"
        : verdict.status === "contradicts"
          ? "border-amber-400/35 bg-amber-400/8 text-amber-100"
          : "border-white/10 bg-white/[0.03] text-zinc-200";

  const VerdictIcon =
    verdict.status === "supports_fbt"
      ? CheckCircle
      : verdict.status === "control_precondition_absent"
        ? Compass
        : verdict.status === "contradicts"
          ? WarningCircle
          : Info;

  return (
    <section className="space-y-4 p-4" aria-label="Causal explanation">
      {/* Honest Single-Seed Verdict */}
      <div data-testid="verdict-banner" className={`rounded-xl border p-3 ${verdictStyle}`}>
        <div className="flex items-start gap-2">
          <VerdictIcon size={16} className="mt-0.5 shrink-0" />
          <div className="min-w-0 space-y-1">
            <h2 className="text-xs font-semibold leading-snug tracking-tight">
              {verdict.headline}
            </h2>
            <p className="text-[11px] leading-relaxed opacity-90">{verdict.detail}</p>
          </div>
        </div>
      </div>

      {/* Who Is Winning & Why Attribution Card */}
      <div
        data-testid="winner-attribution"
        className="space-y-2.5 rounded-xl border border-white/10 bg-[#0C0C0F] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
            <CrownSimple size={14} className="text-[#E69F00]" />
            <span>Why {winner.leaderLabel} Leads</span>
          </div>
          {winner.leaderKind && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-white/8 px-2 py-0.5 font-mono text-[10px] text-zinc-200 tabular-nums">
              <StrategyGlyph kind={winner.leaderKind} />
              <span>{Math.round(winner.leaderSharePct)}%</span>
            </span>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-300">{winner.summary}</p>

        <ul className="space-y-1.5 text-[11px] leading-relaxed text-zinc-400">
          {winner.reasons.map((reason) => (
            <li key={reason} className="flex items-start gap-1.5">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#2DD4BF]" />
              <span>{reason}</span>
            </li>
          ))}
        </ul>

        {winner.suggestedPresetId && winner.suggestedPresetLabel && onLoadPreset && (
          <button
            type="button"
            data-testid="suggested-experiment-btn"
            onClick={() => onLoadPreset(winner.suggestedPresetId!)}
            className="inline-flex w-full items-center justify-between rounded-lg border border-[#2DD4BF]/35 bg-[#2DD4BF]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#CCFBF1] transition hover:bg-[#2DD4BF]/18"
          >
            <span>{winner.suggestedPresetLabel}</span>
            <ArrowRight size={13} className="shrink-0 text-[#2DD4BF]" />
          </button>
        )}
      </div>

      {/* Collapsible Species Field Guide (Who is Who & What Each Represents) */}
      <div className="rounded-xl border border-white/8 bg-[#0C0C0F]">
        <button
          type="button"
          data-testid="species-guide-toggle"
          aria-expanded={guideOpen}
          onClick={() => setGuideOpen((o) => !o)}
          className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium text-zinc-200 hover:bg-white/[0.03]"
        >
          <span className="flex items-center gap-1.5">
            <BookOpenText size={14} className="text-[#2DD4BF]" />
            <span>Who Is Who (What Each Agent Represents)</span>
          </span>
          {guideOpen ? <CaretUp size={13} /> : <CaretDown size={13} />}
        </button>

        {guideOpen && (
          <div
            data-testid="species-guide-body"
            className="space-y-2.5 border-t border-white/8 p-3 text-[11px]"
          >
            {AGENT_TYPES_ORDERED.map((kind) => {
              const profile = STRATEGY_GUIDE[kind];
              const isFocused = focusedKind === kind;
              return (
                <div
                  key={kind}
                  className={`space-y-1 rounded-lg border p-2.5 ${
                    isFocused ? "border-[#2DD4BF]/40 bg-[#2DD4BF]/6" : "border-white/6 bg-[#111114]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-zinc-100">
                      <StrategyGlyph kind={kind} />
                      <span>{profile.name}</span>
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400">{profile.shortRole}</span>
                  </div>
                  <p className="leading-relaxed text-zinc-300">{profile.represents}</p>
                  <p className="leading-relaxed text-zinc-400">
                    <strong className="text-zinc-300">Outcome:</strong> {profile.whyItWinsOrLoses}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 0-255 Perceptual Aliasing & Truth-Bin Impurity Strip */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-zinc-300">Perceptual Aliasing (0 to 255)</span>
          <span className="font-mono tabular-nums text-zinc-400">
            {precond ? (
              <span className="text-amber-300">
                {impureCount}/{purity.length} bins mixed
              </span>
            ) : (
              <span className="text-sky-300">0/{purity.length} mixed (pure control)</span>
            )}
          </span>
        </div>

        {/* True payoff bands track */}
        <div className="space-y-1">
          <div className="relative h-2.5 w-full overflow-hidden rounded bg-[#18181D] ring-1 ring-white/8">
            {snapshot.rules.goodBands.map(([lo, hi]) => (
              <div
                key={`${lo}-${hi}`}
                style={{
                  left: `${(lo / 255) * 100}%`,
                  width: `${((hi - lo + 1) / 256) * 100}%`,
                }}
                className="absolute top-0 bottom-0 bg-[#2DD4BF]/70"
                title={`True good band [${lo}, ${hi}]`}
              />
            ))}
          </div>

          {/* Discretized truth bins aligned underneath */}
          <div className="flex h-5 w-full gap-px overflow-hidden rounded bg-[#09090B]">
            {purity.map((b) => {
              const bg = b.isPure
                ? b.goodFrac === 1
                  ? "bg-emerald-500/35 text-emerald-200"
                  : "bg-zinc-800/90 text-zinc-300"
                : "bg-amber-500/35 text-amber-200 ring-1 ring-inset ring-amber-400/50";
              return (
                <div
                  key={b.label}
                  className={`flex flex-1 items-center justify-center font-mono text-[9px] tabular-nums ${bg}`}
                  title={`${b.label} [${b.lo}..${b.hi}]: ${Math.round(b.goodFrac * 100)}% food (${b.isPure ? "pure" : "ALIASED"})`}
                >
                  {purity.length <= 16 ? b.label : ""}
                </div>
              );
            })}
          </div>
          <div className="flex justify-between font-mono text-[10px] text-zinc-400 tabular-nums">
            <span>0</span>
            <span>Payoff vs {snapshot.rules.truthBins} Truth Bins</span>
            <span>255</span>
          </div>
        </div>
      </div>

      {/* Per-Capita Strategy Telemetry Table */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-zinc-300">Per-Capita Drivers</span>
          <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
            cost {snapshot.rules.truthCost.toFixed(2)} vs {snapshot.rules.uiCost.toFixed(2)}/step
          </span>
        </div>

        <section
          // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 keyboard-scrollable table region
          tabIndex={0}
          aria-label="Per-capita strategy drivers table"
          className="overflow-x-auto focus:outline-none focus-visible:ring-1 focus-visible:ring-[#2DD4BF]"
        >
          <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
            <thead>
              <tr className="border-b border-white/8 text-[10px] text-zinc-400">
                <th className="py-1.5 pr-2 font-medium">Strategy</th>
                <th className="px-1.5 py-1.5 text-right font-medium">Pop</th>
                <th className="px-1.5 py-1.5 text-right font-medium">Share</th>
                <th className="px-1.5 py-1.5 text-right font-medium">Energy</th>
                <th className="px-1.5 py-1.5 text-right font-medium">Cats</th>
                <th className="py-1.5 pl-1.5 text-right font-medium">Trend</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((ks) => {
                const tr = trends[ks.kind];
                const meta = KIND_META[ks.kind];
                const profile = STRATEGY_GUIDE[ks.kind];
                const trendColor =
                  tr.direction === "growing"
                    ? "text-emerald-400"
                    : tr.direction === "declining"
                      ? "text-rose-400"
                      : tr.direction === "extinct"
                        ? "text-zinc-400"
                        : "text-zinc-300";
                return (
                  <tr key={ks.kind} className="border-b border-white/[0.04] last:border-b-0">
                    <td className="py-1.5 pr-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFocusedKind(ks.kind);
                          setGuideOpen(true);
                        }}
                        title={`${profile.shortRole}: click to read role guide`}
                        className="flex items-center gap-1.5 text-left font-sans text-xs text-zinc-200 hover:text-[#2DD4BF]"
                      >
                        <StrategyGlyph kind={ks.kind} />
                        <span>{meta.label}</span>
                      </button>
                    </td>
                    <td className="px-1.5 py-1.5 text-right text-zinc-100">{ks.count}</td>
                    <td className="px-1.5 py-1.5 text-right text-zinc-300">
                      {Math.round(tr.share * 100)}%
                    </td>
                    <td className="px-1.5 py-1.5 text-right text-zinc-300">
                      {ks.count > 0 ? ks.meanEnergy.toFixed(0) : "n/a"}
                    </td>
                    <td className="px-1.5 py-1.5 text-right text-zinc-400">
                      {ks.count > 0 ? ks.medianCategories.toFixed(0) : "n/a"}
                    </td>
                    <td className={`py-1.5 pl-1.5 text-right text-[10px] ${trendColor}`}>
                      {tr.direction}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {truthExtinctAt !== null && (
          <div className="rounded-lg border border-white/8 bg-[#0C0C0F] px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 tabular-nums">
            Truth exclusion onset: step {truthExtinctAt.toLocaleString()}
          </div>
        )}
      </div>

      {/* Evolving-UI Band Discovery Gauge */}
      {evoAlign !== null && (
        <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#0C0C0F] p-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-zinc-200">Evolving-UI Band Alignment</span>
            <span className="font-mono text-[#009E73] tabular-nums">
              Jaccard {(evoAlign.jaccard * 100).toFixed(0)}%
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 font-mono text-[11px] tabular-nums">
            <div>
              <div className="text-[10px] text-zinc-400">Recall (good found)</div>
              <div className="text-sm font-semibold text-zinc-100">
                {(evoAlign.recall * 100).toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-400">Precision (food true)</div>
              <div className="text-sm font-semibold text-zinc-100">
                {(evoAlign.precision * 100).toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

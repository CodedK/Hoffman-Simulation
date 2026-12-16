import { STRATEGY_GUIDE, bandOverlap, truthBinPurity } from "@/analysis/explanation";
import { agentsAt, isGoodCell } from "@/engine/snapshot";
import type { AgentSnapshot, SimulationSnapshot } from "@/engine/types";
import { ArrowsClockwise, Crosshair, Warning } from "@phosphor-icons/react";

interface CausalInspectorProps {
  snapshot: SimulationSnapshot | null;
  selectedCell: readonly [number, number] | null;
  selectedAgentIndex: number;
  onCycleAgent: () => void;
}

export function CausalInspector({
  snapshot,
  selectedCell,
  selectedAgentIndex,
  onCycleAgent,
}: CausalInspectorProps) {
  if (!snapshot || !selectedCell) {
    return (
      <section className="p-4" aria-label="Causal agent inspector">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
          <Crosshair size={15} className="text-[#2DD4BF]" />
          <span>Causal Agent Inspector</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          Click any cell on the world viewport to inspect its hidden state, true payoff, perceived
          category, learned value table, and energy ledger.
        </p>
      </section>
    );
  }

  const [cx, cy] = selectedCell;
  const w = snapshot.environment.trueStates[cx * snapshot.environment.gridSize + cy]!;
  const good = isGoodCell(snapshot.environment, cx, cy);
  const occupants = agentsAt(snapshot, cx, cy);
  const agent: AgentSnapshot | undefined =
    occupants[selectedAgentIndex % Math.max(1, occupants.length)];

  if (!agent) {
    return (
      <section className="space-y-2 p-4" aria-label="Causal agent inspector">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-zinc-200">
            Cell ({cx}, {cy})
          </span>
          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">Empty</span>
        </div>
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/8 bg-[#0C0C0F] p-2.5 font-mono text-xs tabular-nums">
          <div>
            <div className="text-[10px] text-zinc-400">Hidden State</div>
            <div className="text-zinc-100">{w} / 255</div>
          </div>
          <div>
            <div className="text-[10px] text-zinc-400">True Payoff</div>
            <div className={good ? "text-[#2DD4BF]" : "text-rose-400"}>
              {good
                ? `food (+${snapshot.rules.energyGainFood})`
                : `danger (-${snapshot.rules.energyLossDanger})`}
            </div>
          </div>
        </div>
      </section>
    );
  }

  const purity = truthBinPurity(snapshot.rules);
  const ambiguousBin =
    agent.kind === "truth"
      ? purity.find((b) => b.label === agent.perceivedCategory && !b.isPure)
      : undefined;

  const evoOverlap =
    agent.bands !== null ? bandOverlap(agent.bands, snapshot.rules.goodBands) : null;

  return (
    <section
      data-testid="causal-inspector"
      className="space-y-3 p-4"
      aria-label="Causal agent inspector"
    >
      {/* Header + co-located agent cycling */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold text-zinc-100">{agent.agentId}</span>
            <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
              {STRATEGY_GUIDE[agent.kind].name}
            </span>
          </div>
          {occupants.length > 1 && (
            <button
              type="button"
              onClick={onCycleAgent}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#18181D] px-2 py-1 font-mono text-[10px] text-zinc-200 hover:border-[#2DD4BF]/40"
              title="Cycle co-located agents (C)"
            >
              <ArrowsClockwise size={11} />
              <span>
                {(selectedAgentIndex % occupants.length) + 1}/{occupants.length}
              </span>
            </button>
          )}
        </div>
        <p className="text-[11px] leading-snug text-zinc-400">
          {STRATEGY_GUIDE[agent.kind].shortRole}: {STRATEGY_GUIDE[agent.kind].represents}
        </p>
      </div>

      {/* Vital Stats */}
      <div className="grid grid-cols-3 gap-2 rounded-lg border border-white/8 bg-[#0C0C0F] p-2.5 font-mono text-xs tabular-nums">
        <div>
          <div className="text-[10px] text-zinc-400">Energy</div>
          <div className="font-semibold text-zinc-100">{agent.energy.toFixed(1)}</div>
        </div>
        <div>
          <div className="text-[10px] text-zinc-400">Age</div>
          <div className="text-zinc-200">{agent.age}</div>
        </div>
        <div>
          <div className="text-[10px] text-zinc-400">Offspring</div>
          <div className="text-zinc-200">{agent.totalOffspring}</div>
        </div>
      </div>

      {/* Causal Chain: Reality -> Perception -> Value -> Action */}
      <div className="space-y-1.5 rounded-lg border border-white/8 bg-[#0C0C0F] p-2.5 font-mono text-[11px] tabular-nums">
        <div className="flex justify-between">
          <span className="text-zinc-400">
            Cell ({cx}, {cy}) state
          </span>
          <span className="text-zinc-100">
            {w} ({good ? "food +" : "danger -"})
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-400">Perceives</span>
          <span className="font-semibold text-[#2DD4BF]">{agent.perceivedCategory}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-400">Learned E</span>
          <span className="text-zinc-200">
            {agent.learnedEstimate === null
              ? "unseen"
              : `${agent.learnedEstimate >= 0 ? "+" : ""}${agent.learnedEstimate.toFixed(2)} (n=${agent.learnedCount})`}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-400">Last decision</span>
          <span className="text-zinc-200">
            {agent.decisionCategory === null
              ? "newborn"
              : `${agent.decisionCategory} -> ${agent.lastAction ?? "n/a"}`}
          </span>
        </div>
        {agent.lastEnergyChange !== null && (
          <div className="flex justify-between border-t border-white/6 pt-1.5">
            <span className="text-zinc-400">Last net delta</span>
            <span className={agent.lastEnergyChange >= 0 ? "text-emerald-400" : "text-rose-400"}>
              {agent.lastEnergyChange >= 0 ? "+" : ""}
              {agent.lastEnergyChange.toFixed(2)} (cost -{agent.perceptionCost.toFixed(2)})
            </span>
          </div>
        )}
      </div>

      {/* Aliasing Ambiguity Warning */}
      {ambiguousBin && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-400/35 bg-amber-400/10 p-2.5 text-[11px] text-amber-100">
          <Warning size={15} className="mt-0.5 shrink-0 text-amber-300" />
          <span>
            Ambiguous bin: <strong className="font-mono">{ambiguousBin.label}</strong> [
            {ambiguousBin.lo}..{ambiguousBin.hi}] is {Math.round(ambiguousBin.goodFrac * 100)}%
            food. Truth cannot tell food from danger here.
          </span>
        </div>
      )}

      {/* Visual 0-255 Heritable Band Alignment Ruler for EvolvingUIAgent */}
      {agent.bands !== null && evoOverlap !== null && (
        <div className="space-y-1.5 rounded-lg border border-white/8 bg-[#0C0C0F] p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-zinc-300">Heritable Bands vs Truth</span>
            <span className="font-mono text-[10px] text-[#009E73] tabular-nums">
              R {Math.round(evoOverlap.recall * 100)}% / P {Math.round(evoOverlap.precision * 100)}%
            </span>
          </div>

          <div className="space-y-1">
            <div className="relative h-2 w-full overflow-hidden rounded bg-zinc-900">
              {snapshot.rules.goodBands.map(([lo, hi]) => (
                <div
                  key={`true-${lo}-${hi}`}
                  style={{
                    left: `${(lo / 255) * 100}%`,
                    width: `${((hi - lo + 1) / 256) * 100}%`,
                  }}
                  className="absolute top-0 bottom-0 bg-[#2DD4BF]/70"
                />
              ))}
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded bg-zinc-900">
              {agent.bands.map(([lo, hi], idx) => (
                <div
                  key={`evo-${idx}-${lo}-${hi}`}
                  style={{
                    left: `${(lo / 255) * 100}%`,
                    width: `${((hi - lo + 1) / 256) * 100}%`,
                  }}
                  className="absolute top-0 bottom-0 bg-[#009E73]"
                />
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-1 pt-0.5 font-mono text-[10px] text-zinc-400 tabular-nums">
            {agent.bands.map(([lo, hi], idx) => (
              <span key={`tag-${idx}-${lo}-${hi}`} className="rounded bg-white/6 px-1.5 py-0.5">
                [{lo}, {hi}]
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Learned Category Table */}
      {agent.learnedTable.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            Learned Payoff Table
          </div>
          <div className="flex flex-wrap gap-1 font-mono text-[10px] tabular-nums">
            {agent.learnedTable.map((entry) => (
              <span
                key={entry.category}
                className="rounded border border-white/8 bg-[#0C0C0F] px-1.5 py-0.5 text-zinc-300"
              >
                <span className="text-zinc-400">{entry.category}</span>{" "}
                <span className={entry.mean >= 0 ? "text-emerald-400" : "text-rose-400"}>
                  {entry.mean >= 0 ? "+" : ""}
                  {entry.mean.toFixed(1)}
                </span>{" "}
                <span className="text-zinc-400">({entry.count})</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

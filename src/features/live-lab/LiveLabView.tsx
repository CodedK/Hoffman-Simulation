import { STRATEGY_GUIDE } from "@/analysis/explanation";
import { agentsAt } from "@/engine/snapshot";
import { AGENT_TYPES_ORDERED } from "@/engine/types";
import { type WorldViewMode, useLabStore } from "@/store/labStore";
import { Eye, GridFour, SplitHorizontal, Target, UsersThree, X } from "@phosphor-icons/react";
import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CausalInspector } from "./CausalInspector";
import { PopulationChart } from "./PopulationChart";
import { TransportIsland } from "./TransportIsland";
import { StrategyGlyph, WhyPanel } from "./WhyPanel";
import { WorldCanvas } from "./WorldCanvas";

const VIEW_MODES: { id: WorldViewMode; label: string; keyHint: string; icon: typeof Eye }[] = [
  { id: "truth", label: "Truth", keyHint: "1", icon: GridFour },
  { id: "fitness", label: "Fitness", keyHint: "2", icon: Target },
  { id: "agents", label: "Agents", keyHint: "3", icon: UsersThree },
  { id: "perception", label: "Lens", keyHint: "4", icon: Eye },
  { id: "split", label: "Split", keyHint: "5", icon: SplitHorizontal },
];

export function LiveLabView() {
  const snapshot = useLabStore((s) => s.snapshot);
  const history = useLabStore((s) => s.history);
  const config = useLabStore((s) => s.config);
  const presetId = useLabStore((s) => s.presetId);
  const playing = useLabStore((s) => s.playing);
  const speed = useLabStore((s) => s.speed);
  const turbo = useLabStore((s) => s.turbo);
  const viewMode = useLabStore((s) => s.viewMode);
  const splitRatio = useLabStore((s) => s.splitRatio);
  const zoom = useLabStore((s) => s.zoom);
  const selectedCell = useLabStore((s) => s.selectedCell);
  const selectedAgentIndex = useLabStore((s) => s.selectedAgentIndex);
  const hoveredCell = useLabStore((s) => s.hoveredCell);
  const stepsPerSecond = useLabStore((s) => s.stepsPerSecond);
  const extinct = useLabStore((s) => s.extinct);
  const done = useLabStore((s) => s.done);
  const fingerprint = useLabStore((s) => s.fingerprint);
  const shortcutsOpen = useLabStore((s) => s.shortcutsOpen);

  const setViewMode = useLabStore((s) => s.setViewMode);
  const setSplitRatio = useLabStore((s) => s.setSplitRatio);
  const setZoom = useLabStore((s) => s.setZoom);
  const adjustSpeed = useLabStore((s) => s.adjustSpeed);
  const toggleTurbo = useLabStore((s) => s.toggleTurbo);
  const togglePlay = useLabStore((s) => s.togglePlay);
  const stepOnce = useLabStore((s) => s.stepOnce);
  const resetSim = useLabStore((s) => s.resetSim);
  const loadPreset = useLabStore((s) => s.loadPreset);
  const selectCell = useLabStore((s) => s.selectCell);
  const setHoveredCell = useLabStore((s) => s.setHoveredCell);
  const cycleAgentAtCell = useLabStore((s) => s.cycleAgentAtCell);
  const setShortcutsOpen = useLabStore((s) => s.setShortcutsOpen);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mobileRailTab, setMobileRailTab] = useState<"why" | "inspector" | "chart">("why");

  const selectedAgent = useMemo(() => {
    if (!snapshot || !selectedCell) return null;
    const occ = agentsAt(snapshot, selectedCell[0], selectedCell[1]);
    if (occ.length === 0) return null;
    return occ[selectedAgentIndex % occ.length] ?? null;
  }, [snapshot, selectedCell, selectedAgentIndex]);

  const exportViewportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = `hoffman-${presetId}-step-${snapshot?.step ?? 0}.png`;
    a.click();
  }, [presetId, snapshot?.step]);

  // Global keyboard shortcuts matching RUNBOOK conventions (ignoring inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          togglePlay();
          break;
        case "n":
        case "N":
          stepOnce();
          break;
        case "r":
        case "R":
          resetSim();
          break;
        case "[":
          adjustSpeed(-1);
          break;
        case "]":
          adjustSpeed(1);
          break;
        case "t":
        case "T":
          toggleTurbo();
          break;
        case "1":
          setViewMode("truth");
          break;
        case "2":
          setViewMode("fitness");
          break;
        case "3":
          setViewMode("agents");
          break;
        case "4":
          setViewMode("perception");
          break;
        case "5":
          setViewMode("split");
          break;
        case "c":
        case "C":
          cycleAgentAtCell();
          break;
        case "+":
        case "=":
          setZoom(zoom + 0.15);
          break;
        case "-":
          setZoom(zoom - 0.15);
          break;
        case "s":
        case "S":
          exportViewportPng();
          break;
        case "?":
          setShortcutsOpen(!shortcutsOpen);
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    togglePlay,
    stepOnce,
    resetSim,
    adjustSpeed,
    toggleTurbo,
    setViewMode,
    cycleAgentAtCell,
    setZoom,
    zoom,
    exportViewportPng,
    setShortcutsOpen,
    shortcutsOpen,
  ]);

  return (
    <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_420px]">
      {/* Left 68%: Optical World Viewport + View Switcher + Transport Island */}
      <div className="flex min-h-[520px] flex-col border-b border-white/8 bg-[#09090B] lg:border-r lg:border-b-0">
        {/* Sub-toolbar: Lens switcher & deterministic fingerprint */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#111114]/70 px-4 py-2">
          <div
            className="inline-flex flex-wrap items-center gap-1"
            role="tablist"
            aria-label="World view mode"
          >
            {VIEW_MODES.map((m) => {
              const Icon = m.icon;
              const active = viewMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`view-${m.id}`}
                  onClick={() => setViewMode(m.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                    active
                      ? "bg-[#2DD4BF]/15 text-[#2DD4BF] ring-1 ring-[#2DD4BF]/35"
                      : "text-zinc-400 hover:bg-white/6 hover:text-zinc-200"
                  }`}
                >
                  <Icon size={14} />
                  <span>{m.label}</span>
                  <kbd className="hidden rounded bg-white/8 px-1 font-mono text-[10px] text-zinc-300 sm:inline">
                    {m.keyHint}
                  </kbd>
                </button>
              );
            })}
          </div>

          <div className="hidden items-center gap-3 font-mono text-[11px] text-zinc-400 tabular-nums md:flex">
            <span>Pop {snapshot?.metrics.population ?? 0}</span>
            <span>Food {snapshot?.environment.foodCells ?? 0}</span>
            {fingerprint && (
              <span
                title="Deterministic SHA-256 initial state fingerprint"
                className="text-zinc-400"
              >
                SHA {fingerprint.slice(0, 8)}
              </span>
            )}
          </div>
        </div>

        {/* Always-visible Species Legend Strip so users instantly know who is what on the grid */}
        <div
          data-testid="species-legend"
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/6 bg-[#0C0C0F] px-4 py-1.5 text-[11px]"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {AGENT_TYPES_ORDERED.map((kind) => {
              const p = STRATEGY_GUIDE[kind];
              const active = config.initial_agent_types.includes(kind);
              return (
                <div
                  key={kind}
                  className={`flex items-center gap-1.5 ${active ? "text-zinc-200" : "text-zinc-400 opacity-60"}`}
                  title={p.represents}
                >
                  <StrategyGlyph kind={kind} />
                  <span className="font-medium">{p.name}</span>
                  <span className="hidden text-zinc-400 sm:inline">({p.shortRole})</span>
                </div>
              );
            })}
          </div>
          <div className="hidden items-center gap-2 font-mono text-[10px] text-zinc-400 xl:flex">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#18604E]" />
              Food tile
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#14161E] ring-1 ring-white/15" />
              Danger tile
            </span>
          </div>
        </div>

        <WorldCanvas
          snapshot={snapshot}
          viewMode={viewMode}
          splitRatio={splitRatio}
          zoom={zoom}
          selectedCell={selectedCell}
          selectedAgent={selectedAgent}
          hoveredCell={hoveredCell}
          onSelectCell={(cell) => {
            selectCell(cell);
            setMobileRailTab("inspector");
          }}
          onHoverCell={setHoveredCell}
          onSplitRatioChange={setSplitRatio}
          canvasRef={canvasRef}
        />

        <TransportIsland
          playing={playing}
          speed={speed}
          turbo={turbo}
          zoom={zoom}
          seed={config.seed}
          presetId={presetId}
          extinct={extinct}
          done={done}
          step={snapshot?.step ?? 0}
          maxSteps={config.num_steps}
          stepsPerSecond={stepsPerSecond}
          onTogglePlay={togglePlay}
          onStepOnce={stepOnce}
          onReset={resetSim}
          onAdjustSpeed={adjustSpeed}
          onToggleTurbo={toggleTurbo}
          onZoomChange={setZoom}
          onSelectPreset={(id) => loadPreset(id)}
          onExportSnapshot={exportViewportPng}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </div>

      {/* Right 32%: Causal Telemetry Rail (stacked tabs on mobile < 1024px) */}
      <aside className="flex flex-col bg-[#111114] lg:max-h-[calc(100dvh-52px)] lg:overflow-y-auto">
        {/* Mobile tab switcher */}
        <div className="flex border-b border-white/8 lg:hidden">
          {(["why", "inspector", "chart"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setMobileRailTab(tab)}
              className={`flex-1 py-2.5 text-xs font-medium capitalize transition ${
                mobileRailTab === tab
                  ? "border-b-2 border-[#2DD4BF] text-[#2DD4BF]"
                  : "text-zinc-400"
              }`}
            >
              {tab === "why" ? "Why" : tab === "inspector" ? "Inspector" : "Chart"}
            </button>
          ))}
        </div>

        <div className={mobileRailTab === "why" ? "block lg:block" : "hidden lg:block"}>
          <WhyPanel snapshot={snapshot} history={history} onLoadPreset={(id) => loadPreset(id)} />
        </div>

        <div
          className={`border-t border-white/8 ${mobileRailTab === "inspector" ? "block lg:block" : "hidden lg:block"}`}
        >
          <CausalInspector
            snapshot={snapshot}
            selectedCell={selectedCell}
            selectedAgentIndex={selectedAgentIndex}
            onCycleAgent={cycleAgentAtCell}
          />
        </div>

        <div
          className={`border-t border-white/8 ${mobileRailTab === "chart" ? "block lg:block" : "hidden lg:block"}`}
        >
          <PopulationChart history={history} />
        </div>
      </aside>

      {/* Keyboard Shortcuts Reference Modal */}
      <Dialog.Root open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-white/10 bg-[#111114] p-5 text-zinc-100 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <Dialog.Title className="text-sm font-semibold">Keyboard Shortcuts</Dialog.Title>
              <Dialog.Close
                aria-label="Close shortcuts"
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:text-zinc-100"
              >
                <X size={14} />
              </Dialog.Close>
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono text-xs">
              {[
                ["Space", "Play / Pause"],
                ["N", "Step once"],
                ["R", "Reset run"],
                ["[ / ]", "Slower / Faster"],
                ["T", "Turbo mode"],
                ["1 .. 5", "Switch world lens"],
                ["C", "Cycle cell agents"],
                ["+ / -", "Zoom viewport"],
                ["S", "Export PNG"],
                ["?", "Toggle this dialog"],
              ].map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between rounded-lg border border-white/6 bg-[#0C0C0F] px-2.5 py-1.5"
                >
                  <kbd className="text-[#2DD4BF]">{key}</kbd>
                  <span className="font-sans text-[11px] text-zinc-300">{desc}</span>
                </div>
              ))}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

import { REGIME_PRESETS } from "@/engine/presets";
import {
  ArrowCounterClockwise,
  Camera,
  FastForward,
  Keyboard,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Pause,
  Play,
  SkipForward,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";

interface TransportIslandProps {
  playing: boolean;
  speed: number;
  turbo: boolean;
  zoom: number;
  seed: number | null;
  presetId: string;
  extinct: boolean;
  done: boolean;
  step: number;
  maxSteps: number;
  stepsPerSecond: number;
  onTogglePlay: () => void;
  onStepOnce: () => void;
  onReset: (seed?: number) => void;
  onAdjustSpeed: (delta: number) => void;
  onToggleTurbo: () => void;
  onZoomChange: (z: number) => void;
  onSelectPreset: (id: string) => void;
  onExportSnapshot: () => void;
  onOpenShortcuts: () => void;
}

export function TransportIsland({
  playing,
  speed,
  turbo,
  zoom,
  seed,
  presetId,
  extinct,
  done,
  step,
  maxSteps,
  stepsPerSecond,
  onTogglePlay,
  onStepOnce,
  onReset,
  onAdjustSpeed,
  onToggleTurbo,
  onZoomChange,
  onSelectPreset,
  onExportSnapshot,
  onOpenShortcuts,
}: TransportIslandProps) {
  const [seedInput, setSeedInput] = useState(String(seed ?? 42));

  useEffect(() => {
    setSeedInput(String(seed ?? 42));
  }, [seed]);

  const applySeed = () => {
    const parsed = Number.parseInt(seedInput, 10);
    if (Number.isInteger(parsed)) {
      onReset(parsed);
    }
  };

  return (
    <div className="border-t border-white/8 bg-[#111114]/95 px-3 py-2 backdrop-blur-md">
      <div className="mx-auto flex flex-wrap items-center justify-between gap-2 xl:flex-nowrap">
        {/* Primary transport buttons */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="play-pause-btn"
            onClick={onTogglePlay}
            disabled={extinct || done}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2DD4BF] px-3.5 text-xs font-semibold text-[#042F2E] transition hover:bg-[#5EEAD4] disabled:cursor-not-allowed disabled:opacity-40"
            title="Play or Pause (Space)"
          >
            {playing ? <Pause size={15} weight="fill" /> : <Play size={15} weight="fill" />}
            <span>{playing ? "Pause" : "Run"}</span>
          </button>

          <button
            type="button"
            data-testid="step-once-btn"
            onClick={onStepOnce}
            disabled={extinct || done}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-[#18181D] px-2.5 text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:bg-[#222229] disabled:opacity-40"
            title="Advance 1 step (N)"
          >
            <SkipForward size={15} />
            <span className="hidden sm:inline">Step</span>
          </button>

          <button
            type="button"
            data-testid="reset-sim-btn"
            onClick={() => onReset()}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 bg-[#18181D] px-2.5 text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:bg-[#222229]"
            title="Restart simulation (R)"
          >
            <ArrowCounterClockwise size={15} />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>

        {/* Speed & Turbo */}
        <div className="flex items-center gap-1 rounded-lg border border-white/8 bg-[#0C0C0F] p-1">
          <button
            type="button"
            onClick={() => onAdjustSpeed(-1)}
            aria-label="Decrease simulation speed"
            className="flex h-7 w-7 items-center justify-center rounded-md font-mono text-xs text-zinc-300 hover:bg-white/8"
            title="Slower ([)"
          >
            -
          </button>
          <span className="min-w-[52px] text-center font-mono text-xs text-zinc-200 tabular-nums">
            {turbo ? "TURBO" : `${speed}x`}
          </span>
          <button
            type="button"
            onClick={() => onAdjustSpeed(1)}
            aria-label="Increase simulation speed"
            className="flex h-7 w-7 items-center justify-center rounded-md font-mono text-xs text-zinc-300 hover:bg-white/8"
            title="Faster (])"
          >
            +
          </button>
          <button
            type="button"
            onClick={onToggleTurbo}
            className={`ml-0.5 inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
              turbo
                ? "bg-[#2DD4BF]/20 text-[#2DD4BF] ring-1 ring-[#2DD4BF]/40"
                : "text-zinc-400 hover:bg-white/6 hover:text-zinc-200"
            }`}
            title="Toggle turbo burst mode (T)"
          >
            <FastForward size={13} />
            <span>Turbo</span>
          </button>
        </div>

        {/* Regime Preset & Seed */}
        <div className="flex shrink-0 items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span className="hidden 2xl:inline">Regime</span>
            <select
              aria-label="Simulation regime preset"
              data-testid="preset-select"
              value={presetId}
              onChange={(e) => onSelectPreset(e.target.value)}
              className="h-8 rounded-lg border border-white/10 bg-[#18181D] px-2 text-xs text-zinc-100 focus:border-[#2DD4BF] focus:outline-none"
            >
              {REGIME_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shortLabel}
                </option>
              ))}
            </select>
          </label>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              applySeed();
            }}
            className="flex shrink-0 items-center gap-1"
          >
            <label htmlFor="live-seed-input" className="text-xs text-zinc-400">
              Seed
            </label>
            <input
              id="live-seed-input"
              type="number"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              onBlur={applySeed}
              className="h-8 w-16 rounded-lg border border-white/10 bg-[#18181D] px-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-[#2DD4BF] focus:outline-none"
            />
          </form>
        </div>

        {/* Step Readout & Utility Actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/8 bg-[#0C0C0F] px-2 py-1 font-mono text-[11px] tabular-nums xl:flex">
            <span className="text-zinc-400">STEP</span>
            <span
              data-testid="step-counter"
              className="text-zinc-100"
              title={`Target ${maxSteps.toLocaleString()} steps`}
            >
              {step.toLocaleString()}
            </span>
            {stepsPerSecond > 0 && (
              <span className="text-[#2DD4BF]">
                {Math.round(stepsPerSecond).toLocaleString()} s/s
              </span>
            )}
          </div>

          <div className="hidden items-center gap-0.5 sm:flex">
            <button
              type="button"
              onClick={() => onZoomChange(zoom - 0.15)}
              aria-label="Zoom out"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/8 bg-[#18181D] text-zinc-300 hover:bg-[#222229]"
            >
              <MagnifyingGlassMinus size={14} />
            </button>
            <button
              type="button"
              onClick={() => onZoomChange(zoom + 0.15)}
              aria-label="Zoom in"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/8 bg-[#18181D] text-zinc-300 hover:bg-[#222229]"
            >
              <MagnifyingGlassPlus size={14} />
            </button>
          </div>

          <button
            type="button"
            onClick={onExportSnapshot}
            aria-label="Export snapshot PNG"
            title="Save viewport PNG (S)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/8 bg-[#18181D] text-zinc-300 hover:border-white/20 hover:text-zinc-100"
          >
            <Camera size={15} />
          </button>

          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/8 bg-[#18181D] text-zinc-300 hover:border-white/20 hover:text-zinc-100"
          >
            <Keyboard size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

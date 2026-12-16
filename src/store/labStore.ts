import { type ComputeCapabilities, detectComputeCapabilities } from "@/compute/types";
import { cloneConfig, validateConfig } from "@/engine/config";
import { getPresetById } from "@/engine/presets";
import { agentsAt } from "@/engine/snapshot";
import type { SimulationConfig, SimulationSnapshot, StepMetrics } from "@/engine/types";
import type { SimWorkerRequest, SimWorkerResponse } from "@/workers/protocol";
import { create } from "zustand";

export type WorkspaceTab = "live" | "stats" | "sweeps" | "controls";
export type WorldViewMode = "truth" | "fitness" | "agents" | "perception" | "split";

const MAX_HISTORY_POINTS = 4000;

interface LabStoreState {
  activeTab: WorkspaceTab;
  presetId: string;
  config: SimulationConfig;
  snapshot: SimulationSnapshot | null;
  history: StepMetrics[];
  fingerprint: string;
  playing: boolean;
  speed: number;
  turbo: boolean;
  viewMode: WorldViewMode;
  splitRatio: number;
  zoom: number;
  selectedCell: readonly [number, number] | null;
  selectedAgentIndex: number;
  hoveredCell: readonly [number, number] | null;
  stepsPerSecond: number;
  extinct: boolean;
  done: boolean;
  workerError: string | null;
  paramsOpen: boolean;
  shortcutsOpen: boolean;
  computeCaps: ComputeCapabilities | null;

  setActiveTab: (tab: WorkspaceTab) => void;
  setParamsOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setViewMode: (mode: WorldViewMode) => void;
  setSplitRatio: (ratio: number) => void;
  setZoom: (zoom: number) => void;
  setSpeed: (speed: number) => void;
  adjustSpeed: (delta: number) => void;
  toggleTurbo: () => void;
  togglePlay: () => void;
  setHoveredCell: (cell: readonly [number, number] | null) => void;
  selectCell: (cell: readonly [number, number] | null) => void;
  cycleAgentAtCell: () => void;
  initWorker: () => void;
  destroyWorker: () => void;
  stepOnce: () => void;
  resetSim: (newSeed?: number) => void;
  loadPreset: (presetId: string, seed?: number) => void;
  applyConfig: (cfg: SimulationConfig, switchToLive?: boolean) => void;
  probeCapabilities: () => void;
}

let liveWorker: Worker | null = null;
let pendingRequest = false;
let rafId: number | null = null;
let activeRunId = 0;

function stopLoop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function sendWorker(msg: SimWorkerRequest): void {
  if (liveWorker) {
    liveWorker.postMessage(msg);
  }
}

export const useLabStore = create<LabStoreState>((set, get) => {
  const initialPreset = getPresetById("non_monotone_default");
  const initialConfig = initialPreset.buildConfig(42);

  const scheduleFrame = () => {
    stopLoop();
    const tick = () => {
      const state = get();
      if (!state.playing || state.extinct || state.done) {
        stopLoop();
        if (state.playing && (state.extinct || state.done)) {
          set({ playing: false });
        }
        return;
      }
      if (!pendingRequest && liveWorker) {
        pendingRequest = true;
        const count = state.turbo ? Math.max(40, state.speed * 10) : state.speed;
        sendWorker({ type: "step", runId: activeRunId, count, wantSnapshot: true });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  };

  const attachWorker = (cfg: SimulationConfig) => {
    stopLoop();
    activeRunId += 1;
    const runId = activeRunId;
    pendingRequest = false;
    if (!liveWorker) {
      liveWorker = new Worker(new URL("../workers/sim.worker.ts", import.meta.url), {
        type: "module",
      });
      liveWorker.onmessage = (event: MessageEvent<SimWorkerResponse>) => {
        const res = event.data;
        if (res.runId !== activeRunId) {
          return;
        }
        pendingRequest = false;
        if (res.type === "error") {
          set({ workerError: res.message, playing: false });
          return;
        }
        if (res.type === "ready") {
          set({
            snapshot: res.snapshot,
            fingerprint: res.fingerprint,
            history: res.historyChunk,
            extinct: res.extinct,
            done: res.done,
            workerError: null,
            selectedCell: null,
            selectedAgentIndex: 0,
            stepsPerSecond: 0,
          });
          return;
        }
        if (res.type === "tick") {
          set((prev) => {
            const merged =
              prev.history.length + res.historyChunk.length > MAX_HISTORY_POINTS
                ? prev.history
                    .slice(prev.history.length + res.historyChunk.length - MAX_HISTORY_POINTS)
                    .concat(res.historyChunk)
                : prev.history.concat(res.historyChunk);

            return {
              snapshot: res.snapshot ?? prev.snapshot,
              history: merged,
              stepsPerSecond: res.stepsPerSecond > 0 ? res.stepsPerSecond : prev.stepsPerSecond,
              extinct: res.extinct,
              done: res.done,
              playing: res.extinct || res.done ? false : prev.playing,
            };
          });
        }
      };
      liveWorker.onerror = (ev) => {
        pendingRequest = false;
        set({ workerError: ev.message || "Simulation worker failed", playing: false });
      };
    }

    pendingRequest = true;
    sendWorker({ type: "init", runId, config: cfg, captureRecords: true });
  };

  return {
    activeTab: "live",
    presetId: initialPreset.id,
    config: initialConfig,
    snapshot: null,
    history: [],
    fingerprint: "",
    playing: false,
    speed: 2,
    turbo: false,
    viewMode: "agents",
    splitRatio: 0.5,
    zoom: 1,
    selectedCell: null,
    selectedAgentIndex: 0,
    hoveredCell: null,
    stepsPerSecond: 0,
    extinct: false,
    done: false,
    workerError: null,
    paramsOpen: false,
    shortcutsOpen: false,
    computeCaps: null,

    setActiveTab: (tab) => set({ activeTab: tab }),
    setParamsOpen: (open) => set({ paramsOpen: open }),
    setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
    setViewMode: (mode) => set({ viewMode: mode }),
    setSplitRatio: (ratio) => set({ splitRatio: Math.max(0.08, Math.min(0.92, ratio)) }),
    setZoom: (zoom) => set({ zoom: Math.max(0.6, Math.min(2.5, Number(zoom.toFixed(2)))) }),
    setSpeed: (speed) => set({ speed: Math.max(1, Math.min(64, Math.trunc(speed))) }),
    adjustSpeed: (delta) => {
      const steps = [1, 2, 4, 8, 16, 32, 64];
      const cur = get().speed;
      let idx = steps.findIndex((s) => s >= cur);
      if (idx === -1) idx = steps.length - 1;
      const next = steps[Math.max(0, Math.min(steps.length - 1, idx + delta))]!;
      set({ speed: next, turbo: false });
    },
    toggleTurbo: () => set((s) => ({ turbo: !s.turbo })),
    togglePlay: () => {
      const s = get();
      if (s.extinct || s.done) return;
      const nextPlaying = !s.playing;
      set({ playing: nextPlaying });
      if (nextPlaying) {
        scheduleFrame();
      } else {
        stopLoop();
      }
    },
    setHoveredCell: (cell) => set({ hoveredCell: cell }),
    selectCell: (cell) => set({ selectedCell: cell, selectedAgentIndex: 0 }),
    cycleAgentAtCell: () => {
      const { snapshot, selectedCell, selectedAgentIndex } = get();
      if (!snapshot || !selectedCell) return;
      const occupants = agentsAt(snapshot, selectedCell[0], selectedCell[1]);
      if (occupants.length <= 1) return;
      set({ selectedAgentIndex: (selectedAgentIndex + 1) % occupants.length });
    },
    initWorker: () => {
      if (!liveWorker) {
        attachWorker(get().config);
      }
    },
    destroyWorker: () => {
      stopLoop();
      if (liveWorker) {
        liveWorker.terminate();
        liveWorker = null;
      }
      pendingRequest = false;
    },
    stepOnce: () => {
      const s = get();
      if (s.extinct || s.done || pendingRequest) return;
      if (s.playing) {
        stopLoop();
        set({ playing: false });
      }
      pendingRequest = true;
      sendWorker({ type: "step", runId: activeRunId, count: 1, wantSnapshot: true });
    },
    resetSim: (newSeed) => {
      const cfg = cloneConfig(get().config);
      if (newSeed !== undefined) {
        cfg.seed = newSeed;
      }
      set({ playing: false, config: cfg, selectedCell: null, selectedAgentIndex: 0 });
      attachWorker(cfg);
    },
    loadPreset: (presetId, seed) => {
      const preset = getPresetById(presetId);
      const nextSeed = seed ?? get().config.seed ?? 42;
      const cfg = preset.buildConfig(nextSeed);
      set({
        presetId: preset.id,
        config: cfg,
        playing: false,
        selectedCell: null,
        selectedAgentIndex: 0,
      });
      attachWorker(cfg);
    },
    applyConfig: (rawCfg, switchToLive = false) => {
      const validated = validateConfig(rawCfg);
      set((s) => ({
        config: validated,
        playing: false,
        selectedCell: null,
        selectedAgentIndex: 0,
        activeTab: switchToLive ? "live" : s.activeTab,
      }));
      attachWorker(validated);
    },
    probeCapabilities: () => {
      void detectComputeCapabilities().then((caps) => set({ computeCaps: caps }));
    },
  };
});

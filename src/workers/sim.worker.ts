/// <reference lib="webworker" />

import { stateFingerprint } from "@/engine/fingerprint";
import { HoffmanSimulation } from "@/engine/simulation";
import { buildSnapshot } from "@/engine/snapshot";
import type { StepMetrics, StepStats } from "@/engine/types";
import type { SimWorkerRequest, SimWorkerResponse } from "./protocol";

let sim: HoffmanSimulation | null = null;
let currentRunId = 0;
let lastStats: StepStats | undefined;

function buildMetricsOnly(simInst: HoffmanSimulation, st: StepStats): StepMetrics {
  const counts = simInst.countByKind();
  let energySum = 0;
  for (let i = 0; i < simInst.agentCount; i++) {
    energySum += simInst.energy[i]!;
  }
  return {
    step: simInst.environment.stepCount,
    population: simInst.agentCount,
    counts,
    meanEnergy: simInst.agentCount > 0 ? energySum / simInst.agentCount : 0,
    births: st.reproductions,
    deaths: st.deaths,
    reproductions: st.reproductions,
    movements: st.movements,
    birthsByKind: st.birthsByKind,
    deathsByKind: st.deathsByKind,
  };
}

function post(msg: SimWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

self.onmessage = (event: MessageEvent<SimWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === "init") {
      currentRunId = req.runId;
      sim = new HoffmanSimulation(req.config);
      sim.captureRecords = req.captureRecords;
      lastStats = undefined;
      const snap = buildSnapshot(sim);
      const fp = stateFingerprint(sim);
      const buf = snap.environment.trueStates.buffer;
      post(
        {
          type: "ready",
          runId: currentRunId,
          snapshot: snap,
          fingerprint: fp,
          historyChunk: [snap.metrics],
          extinct: sim.agentCount === 0,
          done: false,
        },
        [buf],
      );
      return;
    }

    // Fence stale messages belonging to an already-superseded simulation run
    if (req.runId !== currentRunId) {
      return;
    }

    if (!sim) {
      post({ type: "error", runId: req.runId, message: "Simulation worker not initialized" });
      return;
    }

    if (req.type === "setCaptureRecords") {
      sim.captureRecords = req.enabled;
      return;
    }

    if (req.type === "snapshot") {
      const snap = buildSnapshot(sim, lastStats);
      post(
        {
          type: "tick",
          runId: currentRunId,
          snapshot: snap,
          historyChunk: [],
          stepsPerSecond: 0,
          extinct: sim.agentCount === 0,
          done: sim.environment.stepCount >= sim.config.num_steps,
        },
        [snap.environment.trueStates.buffer],
      );
      return;
    }

    if (req.type === "step") {
      const stepsToRun = Math.max(1, Math.min(2000, Math.trunc(req.count)));
      const t0 = performance.now();
      const historyChunk: StepMetrics[] = [];
      let executed = 0;

      for (let i = 0; i < stepsToRun; i++) {
        if (sim.agentCount === 0 || sim.environment.stepCount >= sim.config.num_steps) {
          break;
        }
        const st = sim.runOneStep(sim.environment.stepCount);
        lastStats = st;
        executed++;
        historyChunk.push(buildMetricsOnly(sim, st));
      }

      const elapsedMs = Math.max(0.01, performance.now() - t0);
      const stepsPerSecond = executed > 0 ? (executed / elapsedMs) * 1000 : 0;
      const snap = req.wantSnapshot ? buildSnapshot(sim, lastStats) : null;
      const transfer: Transferable[] = snap ? [snap.environment.trueStates.buffer] : [];

      post(
        {
          type: "tick",
          runId: currentRunId,
          snapshot: snap,
          historyChunk,
          stepsPerSecond,
          extinct: sim.agentCount === 0,
          done: sim.environment.stepCount >= sim.config.num_steps,
        },
        transfer,
      );
    }
  } catch (err) {
    post({
      type: "error",
      runId: req.runId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};

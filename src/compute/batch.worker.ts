/// <reference lib="webworker" />

import { cloneConfig } from "@/engine/config";
import { HoffmanSimulation } from "@/engine/simulation";
import type { SimulationConfig } from "@/engine/types";

export interface BatchWorkerTask {
  readonly index: number;
  readonly seed: number;
  readonly config: SimulationConfig;
  readonly steps: number;
}

export interface BatchWorkerResult {
  readonly index: number;
  readonly truthPop: number;
  readonly uiPop: number;
  readonly evoPop: number;
  readonly interfacePop: number;
  readonly truthShare: number;
  readonly extinction: boolean;
  readonly convergenceSteps: number;
  readonly evolvingRecall: number | null;
}

self.onmessage = (event: MessageEvent<BatchWorkerTask>) => {
  const { index, seed, config, steps } = event.data;
  const runCfg = cloneConfig(config);
  runCfg.seed = seed;
  runCfg.num_steps = steps;

  const sim = new HoffmanSimulation(runCfg);
  const res = sim.run(steps);

  const truthPop = res.finalCounts.truth;
  const uiPop = res.finalCounts.ui;
  const evoPop = res.finalCounts.evolving_ui;
  const interfacePop = uiPop + evoPop;
  const totalPop = res.finalPopulation;
  const truthShare = totalPop > 0 ? (truthPop / totalPop) * 100 : 0;

  const payload: BatchWorkerResult = {
    index,
    truthPop,
    uiPop,
    evoPop,
    interfacePop,
    truthShare,
    extinction: res.extinction,
    convergenceSteps: res.totalSteps,
    evolvingRecall: res.evolvingRecall,
  };
  self.postMessage(payload);
};

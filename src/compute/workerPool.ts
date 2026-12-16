import type { MultiRunResults } from "@/analysis/statistics";
import { cloneConfig } from "@/engine/config";
import { HoffmanSimulation } from "@/engine/simulation";
import type { BatchWorkerResult, BatchWorkerTask } from "./batch.worker";
import type { BatchRunOutput, BatchRunRequest } from "./types";

function packResults(items: BatchWorkerResult[]): MultiRunResults {
  return {
    truthPopulations: items.map((r) => r.truthPop),
    uiPopulations: items.map((r) => r.uiPop),
    evolvingUiPopulations: items.map((r) => r.evoPop),
    interfacePopulations: items.map((r) => r.interfacePop),
    truthShares: items.map((r) => r.truthShare),
    extinctionRates: items.map((r) => r.extinction),
    convergenceSteps: items.map((r) => r.convergenceSteps),
    evolvingRecalls: items.map((r) => r.evolvingRecall),
  };
}

/**
 * Tier-1 Multi-Threaded Web Worker Pool for parallel Monte Carlo simulation batches.
 * Falls back cleanly to synchronous SoA execution in Node/Vitest environments.
 */
export async function runWithWorkerPool(req: BatchRunRequest): Promise<BatchRunOutput> {
  const { config, seeds, signal, onProgress } = req;
  const steps = req.steps ?? config.num_steps;
  const total = seeds.length;
  const t0 = performance.now();

  if (total === 0) {
    throw new Error("Batch run requires at least 1 seed");
  }

  // Synchronous fallback when Web Workers are unavailable (e.g. Node unit tests)
  if (typeof Worker === "undefined") {
    const items: BatchWorkerResult[] = [];
    let totalStepsExecuted = 0;
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) {
        throw new DOMException("Batch run aborted", "AbortError");
      }
      const runCfg = cloneConfig(config);
      runCfg.seed = seeds[i]!;
      runCfg.num_steps = steps;
      const sim = new HoffmanSimulation(runCfg);
      const res = sim.run(steps);
      totalStepsExecuted += res.totalSteps;

      const truthPop = res.finalCounts.truth;
      const uiPop = res.finalCounts.ui;
      const evoPop = res.finalCounts.evolving_ui;
      const interfacePop = uiPop + evoPop;
      items.push({
        index: i,
        truthPop,
        uiPop,
        evoPop,
        interfacePop,
        truthShare: res.finalPopulation > 0 ? (truthPop / res.finalPopulation) * 100 : 0,
        extinction: res.extinction,
        convergenceSteps: res.totalSteps,
        evolvingRecall: res.evolvingRecall,
      });

      const elapsedMs = Math.max(0.1, performance.now() - t0);
      onProgress?.({
        completed: i + 1,
        total,
        stepsPerSecond: (totalStepsExecuted / elapsedMs) * 1000,
        backendLabel: "SoA Engine (single thread)",
      });
    }
    const elapsedMs = Math.max(0.1, performance.now() - t0);
    return {
      results: packResults(items),
      engine: "SoA Engine (1 thread)",
      stepsPerSecond: (totalStepsExecuted / elapsedMs) * 1000,
      elapsedMs,
    };
  }

  const hw = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  const poolSize = Math.max(1, Math.min(8, hw, total));
  const backendLabel = `Worker Pool (${poolSize} threads)`;

  return new Promise<BatchRunOutput>((resolve, reject) => {
    const results: (BatchWorkerResult | undefined)[] = new Array(total);
    const workers: Worker[] = [];
    let nextTask = 0;
    let completed = 0;
    let totalStepsExecuted = 0;
    let settled = false;

    const cleanup = () => {
      for (const w of workers) {
        w.terminate();
      }
      workers.length = 0;
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      fail(new DOMException("Batch run aborted", "AbortError"));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    const dispatch = (worker: Worker) => {
      if (settled || nextTask >= total) return;
      const idx = nextTask++;
      const task: BatchWorkerTask = {
        index: idx,
        seed: seeds[idx]!,
        config,
        steps,
      };
      worker.postMessage(task);
    };

    for (let wIdx = 0; wIdx < poolSize; wIdx++) {
      const worker = new Worker(new URL("./batch.worker.ts", import.meta.url), {
        type: "module",
      });
      workers.push(worker);

      worker.onmessage = (event: MessageEvent<BatchWorkerResult>) => {
        if (settled) return;
        const res = event.data;
        results[res.index] = res;
        completed++;
        totalStepsExecuted += res.convergenceSteps;

        const elapsedMs = Math.max(0.1, performance.now() - t0);
        const sps = (totalStepsExecuted / elapsedMs) * 1000;
        onProgress?.({ completed, total, stepsPerSecond: sps, backendLabel });

        if (completed === total) {
          settled = true;
          signal?.removeEventListener("abort", onAbort);
          cleanup();
          resolve({
            results: packResults(results as BatchWorkerResult[]),
            engine: backendLabel,
            stepsPerSecond: sps,
            elapsedMs,
          });
        } else {
          dispatch(worker);
        }
      };

      worker.onerror = (ev) => {
        fail(new Error(ev.message || "Batch worker crashed"));
      };

      dispatch(worker);
    }
  });
}

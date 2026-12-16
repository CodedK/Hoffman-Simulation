import type { SimulationConfig, SimulationSnapshot, StepMetrics } from "@/engine/types";

export type SimWorkerRequest =
  | {
      type: "init";
      runId: number;
      config: SimulationConfig;
      captureRecords: boolean;
    }
  | {
      type: "step";
      runId: number;
      count: number;
      wantSnapshot: boolean;
    }
  | {
      type: "snapshot";
      runId: number;
    }
  | {
      type: "setCaptureRecords";
      runId: number;
      enabled: boolean;
    };

export type SimWorkerResponse =
  | {
      type: "ready";
      runId: number;
      snapshot: SimulationSnapshot;
      fingerprint: string;
      historyChunk: StepMetrics[];
      extinct: boolean;
      done: boolean;
    }
  | {
      type: "tick";
      runId: number;
      snapshot: SimulationSnapshot | null;
      historyChunk: StepMetrics[];
      stepsPerSecond: number;
      extinct: boolean;
      done: boolean;
    }
  | {
      type: "error";
      runId: number;
      message: string;
    };

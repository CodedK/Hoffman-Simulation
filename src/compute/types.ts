import type { MultiRunResults } from "@/analysis/statistics";
import type { SimulationConfig } from "@/engine/types";

export type ComputeBackendChoice = "auto" | "webgpu" | "workers";

export interface ComputeCapabilities {
  readonly webgpuAvailable: boolean;
  readonly webgpuAdapterLabel: string | null;
  readonly workerThreads: number;
}

export interface BatchRunRequest {
  readonly config: SimulationConfig;
  readonly seeds: readonly number[];
  readonly steps?: number;
  readonly backend?: ComputeBackendChoice;
  readonly signal?: AbortSignal;
  readonly onProgress?: (info: BatchProgress) => void;
}

export interface BatchProgress {
  readonly completed: number;
  readonly total: number;
  readonly stepsPerSecond: number;
  readonly backendLabel: string;
}

export interface BatchRunOutput {
  readonly results: MultiRunResults;
  readonly engine: string;
  readonly stepsPerSecond: number;
  readonly elapsedMs: number;
}

let cachedCaps: Promise<ComputeCapabilities> | null = null;

export function detectComputeCapabilities(): Promise<ComputeCapabilities> {
  if (cachedCaps) return cachedCaps;
  cachedCaps = (async () => {
    const hw = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
    const workerThreads = Math.max(1, Math.min(8, hw));

    if (typeof navigator === "undefined" || !("gpu" in navigator) || !navigator.gpu) {
      return { webgpuAvailable: false, webgpuAdapterLabel: null, workerThreads };
    }
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) {
        return { webgpuAvailable: false, webgpuAdapterLabel: null, workerThreads };
      }
      const info = (
        adapter as unknown as {
          info?: { vendor?: string; architecture?: string; description?: string };
        }
      ).info;
      const label =
        info?.description ||
        [info?.vendor, info?.architecture].filter(Boolean).join(" ") ||
        "WebGPU Adapter";
      return {
        webgpuAvailable: true,
        webgpuAdapterLabel: label,
        workerThreads,
      };
    } catch {
      return { webgpuAvailable: false, webgpuAdapterLabel: null, workerThreads };
    }
  })();
  return cachedCaps;
}

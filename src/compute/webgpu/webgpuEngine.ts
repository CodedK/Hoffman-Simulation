import type { MultiRunResults } from "@/analysis/statistics";
import { validateConfig } from "@/engine/config";
import { buildGoodLut, buildPayoffLut, getGoodBands } from "@/engine/payoff";
import { SeededRng } from "@/engine/prng";
import {
  AGENT_TYPES_ORDERED,
  KIND_TO_ID,
  type KindId,
  type SimulationConfig,
} from "@/engine/types";
import { type BatchRunOutput, type BatchRunRequest, detectComputeCapabilities } from "../types";
import { runWithWorkerPool } from "../workerPool";
import { HOFFMAN_WGSL_SHADER } from "./shaders";

const AGENT_STRUCT_WORDS = 16; // 64 bytes per AgentState
const PARAM_STRUCT_BYTES = 24 * 4; // 96 bytes (6 x vec4)

function packMutationTargets(config: SimulationConfig): [number, number, number] {
  const pool: KindId[] = config.mutation_respects_initial_types
    ? AGENT_TYPES_ORDERED.filter((t) => config.initial_agent_types.includes(t)).map(
        (t) => KIND_TO_ID[t],
      )
    : [0, 1, 2];

  const packed: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const others = pool.filter((t) => t !== k);
    const cnt = others.length;
    const t0 = others[0] ?? k;
    const t1 = others[1] ?? t0;
    packed[k] = (cnt & 255) | ((t0 & 255) << 8) | ((t1 & 255) << 16);
  }
  return packed;
}

function buildParamsBuffer(
  config: SimulationConfig,
  numRuns: number,
  stepCount: number,
  baseSeed: number,
  mutPacked: readonly [number, number, number],
): ArrayBuffer {
  const buf = new ArrayBuffer(PARAM_STRUCT_BYTES);
  const u32 = new Uint32Array(buf);
  const f32 = new Float32Array(buf);
  const numCategories = Math.max(config.perception.truth_bins, 2);

  u32[0] = numRuns;
  u32[1] = config.grid_size;
  u32[2] = config.max_agents;
  u32[3] = numCategories;
  u32[4] = config.perception.truth_bins;
  u32[5] = config.environment_update_frequency;
  u32[6] = stepCount;
  u32[7] = baseSeed >>> 0;

  f32[8] = config.perception.truth_cost;
  f32[9] = config.perception.ui_cost;
  f32[10] = config.energy_loss_move;
  f32[11] = config.reproduction_energy_threshold;

  f32[12] = config.reproduction_energy_cost;
  f32[13] = config.mutation_rate;
  f32[14] = config.exploration_rate;
  f32[15] = config.decision_epsilon;

  f32[16] = config.payoff.noise;
  f32[17] = config.environment_volatility;
  f32[18] = config.catastrophe_frequency;
  u32[19] = config.mutation_respects_initial_types ? 1 : 0;

  u32[20] = mutPacked[0];
  u32[21] = mutPacked[1];
  u32[22] = mutPacked[2];
  u32[23] = 0;

  return buf;
}

/**
 * Tier-2 Browser WebGPU Compute Engine executing B independent Hoffman runs
 * simultaneously on GPU storage buffers via WGSL compute shaders.
 */
export async function runWithWebGPU(req: BatchRunRequest): Promise<BatchRunOutput> {
  if (typeof navigator === "undefined" || !("gpu" in navigator) || !navigator.gpu) {
    throw new Error("WebGPU is not available in this environment");
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error("No WebGPU adapter available");
  }

  const config = validateConfig(req.config);
  const B = req.seeds.length;
  const N = config.max_agents;
  const G = config.grid_size;
  const K = Math.max(config.perception.truth_bins, 2);
  const steps = req.steps ?? config.num_steps;
  const baseSeed = req.seeds[0] ?? 12345;
  const stride = 2 * N;

  const device = await adapter.requestDevice();
  const t0 = performance.now();

  try {
    // Guard against exceeding adapter/device storage buffer limits before allocation
    const maxBind = device.limits.maxStorageBufferBindingSize;
    const maxBuf = device.limits.maxBufferSize;
    const requiredBuffers = [
      B * G * G * 4,
      B * stride * AGENT_STRUCT_WORDS * 4,
      B * stride * K * 4,
    ];
    for (const byteSize of requiredBuffers) {
      if (byteSize > maxBind || byteSize > maxBuf) {
        throw new Error(
          `Requested WebGPU batch buffer (${byteSize} bytes) exceeds device limit (${Math.min(maxBind, maxBuf)} bytes)`,
        );
      }
    }

    const shaderModule = device.createShaderModule({ code: HOFFMAN_WGSL_SHADER });
    const compileInfo = await shaderModule.getCompilationInfo();
    const firstError = compileInfo.messages.find((m) => m.type === "error");
    if (firstError) {
      throw new Error(`WGSL compilation error (line ${firstError.lineNum}): ${firstError.message}`);
    }

    // Initialize host buffers using deterministic SeededRng
    const gridData = new Uint32Array(B * G * G);
    const agentData = new ArrayBuffer(B * stride * AGENT_STRUCT_WORDS * 4);
    const agentU32 = new Uint32Array(agentData);
    const agentF32 = new Float32Array(agentData);

    for (let b = 0; b < B; b++) {
      const rng = new SeededRng(req.seeds[b] ?? baseSeed + b);
      const gBase = b * G * G;
      for (let i = 0; i < G * G; i++) {
        gridData[gBase + i] = rng.randInt(0, 255);
      }

      const types = config.initial_agent_types;
      for (let i = 0; i < config.num_agents; i++) {
        const slot = b * stride + i;
        const wOff = slot * AGENT_STRUCT_WORDS;
        const kId = KIND_TO_ID[types[i % types.length]!];
        agentU32[wOff + 0] = 1; // active
        agentU32[wOff + 1] = kId;
        agentU32[wOff + 2] = rng.randBelow(G);
        agentU32[wOff + 3] = rng.randBelow(G);
        agentF32[wOff + 4] = 100.0; // energy
        agentU32[wOff + 5] = 0; // age
        agentU32[wOff + 6] = 0; // offspring
        agentF32[wOff + 7] = 0.0; // cumulative_gain
        if (kId === 2) {
          const lo0 = rng.randInt(0, 240);
          const hi0 = Math.min(255, lo0 + rng.randInt(8, 64));
          const lo1 = rng.randInt(0, 240);
          const hi1 = Math.min(255, lo1 + rng.randInt(8, 64));
          agentU32[wOff + 8] = 2;
          agentU32[wOff + 9] = (lo0 & 255) | ((hi0 & 255) << 8);
          agentU32[wOff + 10] = (lo1 & 255) | ((hi1 & 255) << 8);
        } else {
          agentU32[wOff + 8] = 0;
        }
      }
    }

    const payoffLut = buildPayoffLut(config, 0);
    const goodLutU8 = buildGoodLut(getGoodBands(config, 0));
    const goodLutU32 = new Uint32Array(256);
    for (let i = 0; i < 256; i++) goodLutU32[i] = goodLutU8[i]!;

    const extInit = new Int32Array(B).fill(-1);
    const mutPacked = packMutationTargets(config);

    // Create GPU buffers
    const paramsBuf = device.createBuffer({
      size: PARAM_STRUCT_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const gridBuf = device.createBuffer({
      size: gridData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const agentBuf = device.createBuffer({
      size: agentData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    const learnedMeanBuf = device.createBuffer({
      size: B * stride * K * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const learnedCountBuf = device.createBuffer({
      size: B * stride * K * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const payoffBuf = device.createBuffer({
      size: 256 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const goodBuf = device.createBuffer({
      size: 256 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const extBuf = device.createBuffer({
      size: extInit.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    const scratchOrderBuf = device.createBuffer({
      size: B * stride * 4,
      usage: GPUBufferUsage.STORAGE,
    });
    const scratchFitBuf = device.createBuffer({
      size: B * stride * 4,
      usage: GPUBufferUsage.STORAGE,
    });

    device.queue.writeBuffer(gridBuf, 0, gridData);
    device.queue.writeBuffer(agentBuf, 0, agentData);
    device.queue.writeBuffer(
      payoffBuf,
      0,
      payoffLut.buffer,
      payoffLut.byteOffset,
      payoffLut.byteLength,
    );
    device.queue.writeBuffer(goodBuf, 0, goodLutU32);
    device.queue.writeBuffer(extBuf, 0, extInit);

    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });

    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });
    const stepAgentsPipe = device.createComputePipeline({
      layout: pipelineLayout,
      compute: { module: shaderModule, entryPoint: "step_agents" },
    });
    const selectPipe = device.createComputePipeline({
      layout: pipelineLayout,
      compute: { module: shaderModule, entryPoint: "select_survivors" },
    });
    const envPipe = device.createComputePipeline({
      layout: pipelineLayout,
      compute: { module: shaderModule, entryPoint: "evolve_environment" },
    });

    const bindGroup = device.createBindGroup({
      layout: bindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: paramsBuf } },
        { binding: 1, resource: { buffer: gridBuf } },
        { binding: 2, resource: { buffer: agentBuf } },
        { binding: 3, resource: { buffer: learnedMeanBuf } },
        { binding: 4, resource: { buffer: learnedCountBuf } },
        { binding: 5, resource: { buffer: payoffBuf } },
        { binding: 6, resource: { buffer: goodBuf } },
        { binding: 7, resource: { buffer: extBuf } },
        { binding: 8, resource: { buffer: scratchOrderBuf } },
        { binding: 9, resource: { buffer: scratchFitBuf } },
      ],
    });

    const wgAgentsX = Math.ceil(N / 64);
    const wgBatches = Math.ceil(B / 64);
    const seasonal = (config.payoff.seasonal_drift_period ?? 0) > 0;
    const CHUNK = 50;

    for (let step = 0; step < steps; step++) {
      if (req.signal?.aborted) {
        throw new DOMException("WebGPU batch run aborted", "AbortError");
      }

      if (seasonal && step > 0) {
        const nextPayoff = buildPayoffLut(config, step);
        const nextGood = buildGoodLut(getGoodBands(config, step));
        for (let i = 0; i < 256; i++) goodLutU32[i] = nextGood[i]!;
        device.queue.writeBuffer(
          payoffBuf,
          0,
          nextPayoff.buffer,
          nextPayoff.byteOffset,
          nextPayoff.byteLength,
        );
        device.queue.writeBuffer(goodBuf, 0, goodLutU32);
      }

      const pBuf = buildParamsBuffer(config, B, step, baseSeed, mutPacked);
      device.queue.writeBuffer(paramsBuf, 0, pBuf);

      const encoder = device.createCommandEncoder();
      const pass1 = encoder.beginComputePass();
      pass1.setPipeline(stepAgentsPipe);
      pass1.setBindGroup(0, bindGroup);
      pass1.dispatchWorkgroups(wgAgentsX, B, 1);
      pass1.end();

      const pass2 = encoder.beginComputePass();
      pass2.setPipeline(selectPipe);
      pass2.setBindGroup(0, bindGroup);
      pass2.dispatchWorkgroups(wgBatches, 1, 1);
      pass2.end();

      const pass3 = encoder.beginComputePass();
      pass3.setPipeline(envPipe);
      pass3.setBindGroup(0, bindGroup);
      pass3.dispatchWorkgroups(wgBatches, 1, 1);
      pass3.end();

      device.queue.submit([encoder.finish()]);

      if ((step + 1) % CHUNK === 0 || step === steps - 1) {
        await device.queue.onSubmittedWorkDone();
        const elapsedMs = Math.max(0.1, performance.now() - t0);
        const sps = (((step + 1) * B) / elapsedMs) * 1000;
        req.onProgress?.({
          completed: Math.min(B, Math.round(((step + 1) / steps) * B)),
          total: B,
          stepsPerSecond: sps,
          backendLabel: "WebGPU Compute",
        });
      }
    }

    // Readback final agents + extinction steps
    const readAgentsBuf = device.createBuffer({
      size: agentData.byteLength,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const readExtBuf = device.createBuffer({
      size: extInit.byteLength,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const copyEnc = device.createCommandEncoder();
    copyEnc.copyBufferToBuffer(agentBuf, 0, readAgentsBuf, 0, agentData.byteLength);
    copyEnc.copyBufferToBuffer(extBuf, 0, readExtBuf, 0, extInit.byteLength);
    device.queue.submit([copyEnc.finish()]);

    await Promise.all([
      readAgentsBuf.mapAsync(GPUMapMode.READ),
      readExtBuf.mapAsync(GPUMapMode.READ),
    ]);

    const finalAgentsU32 = new Uint32Array(readAgentsBuf.getMappedRange().slice(0));
    const finalExt = new Int32Array(readExtBuf.getMappedRange().slice(0));
    readAgentsBuf.unmap();
    readExtBuf.unmap();

    const finalGood = buildGoodLut(getGoodBands(config, steps));
    let nGood = 0;
    for (let w = 0; w < 256; w++) if (finalGood[w] === 1) nGood++;

    const truthPopulations: number[] = [];
    const uiPopulations: number[] = [];
    const evolvingUiPopulations: number[] = [];
    const interfacePopulations: number[] = [];
    const truthShares: number[] = [];
    const extinctionRates: boolean[] = [];
    const convergenceSteps: number[] = [];
    const evolvingRecalls: (number | null)[] = [];

    for (let b = 0; b < B; b++) {
      let tPop = 0;
      let uPop = 0;
      let ePop = 0;
      let recallSum = 0;

      for (let i = 0; i < N; i++) {
        const wOff = (b * stride + i) * AGENT_STRUCT_WORDS;
        if (finalAgentsU32[wOff + 0] === 0) continue;
        const k = finalAgentsU32[wOff + 1]!;
        if (k === 0) tPop++;
        else if (k === 1) uPop++;
        else {
          ePop++;
          if (nGood > 0) {
            const bc = finalAgentsU32[wOff + 8]!;
            let hit = 0;
            for (let w = 0; w < 256; w++) {
              if (finalGood[w] !== 1) continue;
              for (let bi = 0; bi < bc; bi++) {
                const pk = finalAgentsU32[wOff + 9 + bi]!;
                const lo = pk & 255;
                const hi = (pk >> 8) & 255;
                if (w >= lo && w <= hi) {
                  hit++;
                  break;
                }
              }
            }
            recallSum += hit / nGood;
          }
        }
      }

      const iPop = uPop + ePop;
      const tot = tPop + iPop;
      const extStep = finalExt[b]!;
      truthPopulations.push(tPop);
      uiPopulations.push(uPop);
      evolvingUiPopulations.push(ePop);
      interfacePopulations.push(iPop);
      truthShares.push(tot > 0 ? (tPop / tot) * 100 : 0);
      extinctionRates.push(tot === 0);
      convergenceSteps.push(extStep >= 0 ? extStep : steps);
      evolvingRecalls.push(ePop > 0 ? recallSum / ePop : null);
    }

    const elapsedMs = Math.max(0.1, performance.now() - t0);
    const totalBatchSteps = convergenceSteps.reduce((acc, s) => acc + s, 0);
    const results: MultiRunResults = {
      truthPopulations,
      uiPopulations,
      evolvingUiPopulations,
      interfacePopulations,
      truthShares,
      extinctionRates,
      convergenceSteps,
      evolvingRecalls,
    };

    const caps = await detectComputeCapabilities();
    return {
      results,
      engine: `WebGPU (${caps.webgpuAdapterLabel ?? "Compute"})`,
      stepsPerSecond: (totalBatchSteps / elapsedMs) * 1000,
      elapsedMs,
    };
  } finally {
    device.destroy();
  }
}

/**
 * Unified batch simulation runner: uses WebGPU when requested/available (and batch >= 8),
 * falling back seamlessly to the Tier-1 Multi-Threaded Web Worker Pool.
 */
export async function runBatchSimulations(req: BatchRunRequest): Promise<BatchRunOutput> {
  const choice = req.backend ?? "auto";
  if (choice !== "workers") {
    const caps = await detectComputeCapabilities();
    const worthGpu = choice === "webgpu" || req.seeds.length >= 8;
    if (caps.webgpuAvailable && worthGpu) {
      try {
        return await runWithWebGPU(req);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          throw err;
        }
        // Seamless fallback to Worker Pool on any WebGPU driver limitation
      }
    }
  }
  return runWithWorkerPool(req);
}

import { cloneConfig, validateConfig } from "./config";
import { EnvironmentCore } from "./environment";
import { buildPayoffLut, truthBinIndex } from "./payoff";
import { SeededRng } from "./prng";
import {
  ACTION_EXPLORE,
  ACTION_MOVE,
  ACTION_NONE,
  ACTION_STAY,
  AGENT_TYPES_ORDERED,
  type AgentKind,
  ID_TO_KIND,
  KIND_TO_ID,
  type KindId,
  type SimulationConfig,
  type SimulationRunResult,
  type StepStats,
} from "./types";

export const MAX_EVO_BANDS = 4;
export const MIN_EVO_BAND_WIDTH = 8;

const MOVE_DX = new Int8Array([1, -1, 0, 0, 1, -1, 1, -1]);
const MOVE_DY = new Int8Array([0, 0, 1, -1, 1, -1, -1, 1]);

/**
 * Pure SoA (Structure-of-Arrays) TypedArray simulation kernel.
 *
 * All per-agent arrays are pre-allocated up to `capacity = max_agents * 2`
 * (double-buffered ping-pong between active/next pools) so `runOneStep()` incurs
 * ZERO heap allocations inside the inner step loop.
 */
export class HoffmanSimulation {
  readonly config: SimulationConfig;
  readonly rng: SeededRng;
  readonly environment: EnvironmentCore;
  readonly capacity: number;
  readonly maxCategories: number;

  stepCount = 0;
  agentCount = 0;
  captureRecords = false;

  // Ping-pong SoA agent storage (buffer A = active, buffer B = scratch next generation)
  // Agent slot indices in [0, agentCount) hold living agents.
  idNum: Uint32Array;
  kind: Uint8Array;
  x: Int16Array;
  y: Int16Array;
  energy: Float32Array;
  age: Int32Array;
  totalOffspring: Int32Array;
  cumulativeGain: Float32Array;

  // Learned incremental mean payoff per perceived category (flat stride = maxCategories)
  learnedMean: Float32Array;
  learnedCount: Int32Array;

  // EvolvingUIAgent heritable bands: flat stride = MAX_EVO_BANDS * 2 (lo, hi) + bandCount
  bands: Uint8Array;
  bandCount: Uint8Array;

  // Observation-only per-agent records for the last step (zero RNG / control-flow impact)
  lastAction: Uint8Array;
  lastDecisionCat: Int16Array;
  lastEnergyChange: Float32Array;
  hasLastRecord: Uint8Array;

  // Scratchpad buffers for newborns + selection (capacity = max_agents * 2)
  private nextIdNum: Uint32Array;
  private nextKind: Uint8Array;
  private nextX: Int16Array;
  private nextY: Int16Array;
  private nextEnergy: Float32Array;
  private nextAge: Int32Array;
  private nextOffspring: Int32Array;
  private nextCumGain: Float32Array;
  private nextLearnedMean: Float32Array;
  private nextLearnedCount: Int32Array;
  private nextBands: Uint8Array;
  private nextBandCount: Uint8Array;
  private nextLastAction: Uint8Array;
  private nextLastDecisionCat: Int16Array;
  private nextLastEnergyChange: Float32Array;
  private nextHasLastRecord: Uint8Array;

  // Selection scratch buffers
  private turnOrder: Int32Array;
  private candOrder: Int32Array;
  private candFitness: Float32Array;
  private keepMask: Uint8Array;
  private payoffLut: Float32Array;
  private mutationTargets: Uint8Array; // 3 kinds * 3 slots: [count, t0, t1]
  private nextAgentUid = 1;

  constructor(rawConfig: unknown) {
    this.config = validateConfig(rawConfig);
    const seed = this.config.seed ?? 12345;
    this.rng = new SeededRng(seed);
    this.environment = new EnvironmentCore(this.config, this.rng);

    this.capacity = Math.max(4, this.config.max_agents * 2);
    this.maxCategories = Math.max(this.config.perception.truth_bins, 2);

    const C = this.capacity;
    const K = this.maxCategories;

    this.idNum = new Uint32Array(C);
    this.kind = new Uint8Array(C);
    this.x = new Int16Array(C);
    this.y = new Int16Array(C);
    this.energy = new Float32Array(C);
    this.age = new Int32Array(C);
    this.totalOffspring = new Int32Array(C);
    this.cumulativeGain = new Float32Array(C);
    this.learnedMean = new Float32Array(C * K);
    this.learnedCount = new Int32Array(C * K);
    this.bands = new Uint8Array(C * MAX_EVO_BANDS * 2);
    this.bandCount = new Uint8Array(C);
    this.lastAction = new Uint8Array(C);
    this.lastDecisionCat = new Int16Array(C);
    this.lastEnergyChange = new Float32Array(C);
    this.hasLastRecord = new Uint8Array(C);

    this.nextIdNum = new Uint32Array(C);
    this.nextKind = new Uint8Array(C);
    this.nextX = new Int16Array(C);
    this.nextY = new Int16Array(C);
    this.nextEnergy = new Float32Array(C);
    this.nextAge = new Int32Array(C);
    this.nextOffspring = new Int32Array(C);
    this.nextCumGain = new Float32Array(C);
    this.nextLearnedMean = new Float32Array(C * K);
    this.nextLearnedCount = new Int32Array(C * K);
    this.nextBands = new Uint8Array(C * MAX_EVO_BANDS * 2);
    this.nextBandCount = new Uint8Array(C);
    this.nextLastAction = new Uint8Array(C);
    this.nextLastDecisionCat = new Int16Array(C);
    this.nextLastEnergyChange = new Float32Array(C);
    this.nextHasLastRecord = new Uint8Array(C);

    this.turnOrder = new Int32Array(C);
    this.candOrder = new Int32Array(C);
    this.candFitness = new Float32Array(C);
    this.keepMask = new Uint8Array(C);
    this.payoffLut = new Float32Array(256);
    this.mutationTargets = this.buildMutationTable();

    buildPayoffLut(this.config, 0, this.payoffLut);
    this.initializePopulation();
  }

  private buildMutationTable(): Uint8Array {
    // Layout per kind k in {0,1,2}: [numOthers, other0, other1]
    const table = new Uint8Array(9);
    const pool: KindId[] = this.config.mutation_respects_initial_types
      ? AGENT_TYPES_ORDERED.filter((t) => this.config.initial_agent_types.includes(t)).map(
          (t) => KIND_TO_ID[t],
        )
      : [0, 1, 2];

    for (let k = 0; k < 3; k++) {
      const others = pool.filter((t) => t !== k);
      table[k * 3] = others.length;
      table[k * 3 + 1] = others[0] ?? k;
      table[k * 3 + 2] = others[1] ?? others[0] ?? k;
    }
    return table;
  }

  private initializePopulation(): void {
    const types = this.config.initial_agent_types;
    const gridSize = this.config.grid_size;
    const numAgents = this.config.num_agents;
    const K = this.maxCategories;

    this.agentCount = numAgents;
    this.learnedMean.fill(0);
    this.learnedCount.fill(0);
    this.lastAction.fill(ACTION_NONE);
    this.lastDecisionCat.fill(-1);
    this.hasLastRecord.fill(0);

    for (let i = 0; i < numAgents; i++) {
      const kindName = types[i % types.length]!;
      const kId = KIND_TO_ID[kindName];
      this.idNum[i] = this.nextAgentUid++;
      this.kind[i] = kId;
      this.x[i] = this.rng.randBelow(gridSize);
      this.y[i] = this.rng.randBelow(gridSize);
      this.energy[i] = 100.0;
      this.age[i] = 0;
      this.totalOffspring[i] = 0;
      this.cumulativeGain[i] = 0.0;

      if (kId === 2) {
        this.initRandomBands(this.bands, this.bandCount, i, 2);
      } else {
        this.bandCount[i] = 0;
      }

      // Clear learned slots for safety
      const base = i * K;
      for (let c = 0; c < K; c++) {
        this.learnedMean[base + c] = 0;
        this.learnedCount[base + c] = 0;
      }
    }
  }

  private initRandomBands(
    bandBuf: Uint8Array,
    countBuf: Uint8Array,
    slot: number,
    n: number,
  ): void {
    const count = Math.max(1, Math.min(MAX_EVO_BANDS, n));
    countBuf[slot] = count;
    const base = slot * MAX_EVO_BANDS * 2;
    for (let b = 0; b < count; b++) {
      const lo = this.rng.randInt(0, 240);
      const width = this.rng.randInt(8, 64);
      const hi = lo + width > 255 ? 255 : lo + width;
      bandBuf[base + b * 2] = lo;
      bandBuf[base + b * 2 + 1] = hi;
    }
  }

  /**
   * Pure RNG-free perception of cell value `w` by agent at `slot`.
   * Returns integer category ID:
   *   - Truth: 0..truth_bins-1
   *   - UI / EvolvingUI: 0 = danger, 1 = food
   */
  perceiveCellValue(slot: number, w: number): number {
    const kId = this.kind[slot]!;
    if (kId === 0) {
      return truthBinIndex(w, this.config.perception.truth_bins);
    }
    if (kId === 1) {
      return this.environment.goodLut[w] === 1 ? 1 : 0;
    }
    const count = this.bandCount[slot]!;
    const base = slot * MAX_EVO_BANDS * 2;
    for (let b = 0; b < count; b++) {
      const lo = this.bands[base + b * 2]!;
      const hi = this.bands[base + b * 2 + 1]!;
      if (w >= lo && w <= hi) {
        return 1;
      }
    }
    return 0;
  }

  perceptionCostOf(kId: number): number {
    return kId === 0 ? this.config.perception.truth_cost : this.config.perception.ui_cost;
  }

  categoryLabel(kId: number, catId: number): string {
    if (kId === 0) {
      return `t${catId}`;
    }
    return catId === 1 ? "food" : "danger";
  }

  /**
   * Advance the simulation by exactly ONE step (the single RNG-consuming unit).
   */
  runOneStep(stepIndex?: number): StepStats {
    this.stepCount = stepIndex !== undefined ? stepIndex : this.environment.stepCount;
    if ((this.config.payoff.seasonal_drift_period ?? 0) > 0) {
      buildPayoffLut(this.config, this.environment.stepCount, this.payoffLut);
    }

    const nAgents = this.agentCount;
    const gridSize = this.config.grid_size;
    const grid = this.environment.grid;
    const K = this.maxCategories;
    const moveCost = this.config.energy_loss_move;
    const reproThreshold = this.config.reproduction_energy_threshold;
    const reproCost = this.config.reproduction_energy_cost;
    const exploreRate = this.config.exploration_rate;
    const epsilon = this.config.decision_epsilon;
    const noise = this.config.payoff.noise;
    const mutRate = this.config.mutation_rate;
    const maxAgents = this.config.max_agents;

    // 1. Fair random turn order via Fisher-Yates (zero allocations)
    for (let i = 0; i < nAgents; i++) {
      this.turnOrder[i] = i;
    }
    this.rng.shuffleInt32(this.turnOrder, nAgents);

    // 2. Refresh environment occupancy counts
    this.environment.agentCounts.fill(0);
    for (let i = 0; i < nAgents; i++) {
      const ax = this.x[i]!;
      const ay = this.y[i]!;
      const idx = ax * gridSize + ay;
      this.environment.agentCounts[idx] = (this.environment.agentCounts[idx] ?? 0) + 1;
    }

    let actionsTaken = 0;
    let energyChanges = 0;
    let movements = 0;
    let reproductions = 0;
    let deaths = 0;
    const birthsByKind: [number, number, number] = [0, 0, 0];
    const deathsByKind: [number, number, number] = [0, 0, 0];

    let nextCount = 0;

    // 3. Each agent perceives, pays perception cost, learns, decides, acts, and reproduces
    for (let t = 0; t < nAgents; t++) {
      const i = this.turnOrder[t]!;
      const kId = this.kind[i]!;

      if (this.energy[i]! <= 0) {
        deaths += 1;
        deathsByKind[kId as KindId] += 1;
        continue;
      }

      const curX = this.x[i]!;
      const curY = this.y[i]!;
      const w = grid[curX * gridSize + curY]!;
      const cat = this.perceiveCellValue(i, w);
      const pCost = this.perceptionCostOf(kId);

      // Pay perception cost every step
      let e = this.energy[i]! - pCost;

      // Noise-free incremental category learning
      const catOffset = i * K + cat;
      const prevCount = this.learnedCount[catOffset]!;
      const nextCatCount = prevCount + 1;
      const prevMean = this.learnedMean[catOffset]!;
      const basePayoff = this.payoffLut[w]!;
      const updatedMean = prevMean + (basePayoff - prevMean) / nextCatCount;
      this.learnedCount[catOffset] = nextCatCount;
      this.learnedMean[catOffset] = updatedMean;

      // Shared learning-based decision rule (identical across all agent types)
      let action: number;
      if (this.rng.nextFloat() < exploreRate) {
        action = ACTION_EXPLORE;
      } else if (updatedMean > epsilon) {
        action = ACTION_STAY;
      } else if (updatedMean < -epsilon) {
        action = ACTION_MOVE;
      } else {
        action = ACTION_EXPLORE;
      }

      // Execute action
      let ax = curX;
      let ay = curY;
      let actionDelta = 0;
      let moved = false;

      if (action === ACTION_STAY) {
        const realized = basePayoff + (noise > 0 ? this.rng.uniform(-noise, noise) : 0);
        if (realized > 0) {
          this.cumulativeGain[i] = this.cumulativeGain[i]! + realized;
        }
        e += realized;
        actionDelta = realized;
      } else if (action === ACTION_MOVE) {
        const dir = this.rng.randBelow(8);
        ax = (curX + MOVE_DX[dir]! + gridSize) % gridSize;
        ay = (curY + MOVE_DY[dir]! + gridSize) % gridSize;
        e -= moveCost;
        actionDelta = -moveCost;
        moved = true;
      } else {
        // ACTION_EXPLORE: move first, then harvest post-move cell
        const dir = this.rng.randBelow(8);
        ax = (curX + MOVE_DX[dir]! + gridSize) % gridSize;
        ay = (curY + MOVE_DY[dir]! + gridSize) % gridSize;
        const postW = grid[ax * gridSize + ay]!;
        const postBase = this.payoffLut[postW]!;
        const realized = postBase + (noise > 0 ? this.rng.uniform(-noise, noise) : 0);
        if (realized > 0) {
          this.cumulativeGain[i] = this.cumulativeGain[i]! + realized;
        }
        const net = realized - moveCost;
        e += net;
        actionDelta = net;
        moved = true;
      }

      const totalDelta = actionDelta - pCost;
      this.x[i] = ax;
      this.y[i] = ay;
      this.energy[i] = e;
      this.age[i] = this.age[i]! + 1;

      actionsTaken += 1;
      energyChanges += totalDelta;
      if (moved) {
        movements += 1;
      }

      // Pure observation record (no RNG, no control-flow effect)
      if (this.captureRecords) {
        this.lastAction[i] = action;
        this.lastDecisionCat[i] = cat;
        this.lastEnergyChange[i] = totalDelta;
        this.hasLastRecord[i] = 1;
      }

      // Reproduction
      if (e >= reproThreshold) {
        e -= reproCost;
        this.energy[i] = e;
        this.totalOffspring[i] = this.totalOffspring[i]! + 1;

        let offKind = kId;
        if (this.rng.nextFloat() < mutRate) {
          const nOthers = this.mutationTargets[kId * 3]!;
          if (nOthers === 1) {
            offKind = this.mutationTargets[kId * 3 + 1]!;
          } else if (nOthers >= 2) {
            offKind = this.mutationTargets[kId * 3 + 1 + this.rng.randBelow(2)]!;
          }
        }

        const dst = nextCount++;
        this.writeNewbornToNext(dst, offKind, ax, ay, reproCost, i, kId, mutRate);
        reproductions += 1;
        birthsByKind[offKind as KindId] += 1;
      }

      // Keep parent if alive
      if (e > 0) {
        const dst = nextCount++;
        this.copyActiveToNext(i, dst);
      } else {
        deaths += 1;
        deathsByKind[kId as KindId] += 1;
      }
    }

    // 4. Carrying-capacity selection (80% deterministic elitist + 20% uniform random drift)
    if (nextCount > maxAgents) {
      for (let i = 0; i < nextCount; i++) {
        this.candOrder[i] = i;
        const eVal = this.nextEnergy[i]!;
        this.candFitness[i] = (eVal > 0 ? eVal : 0) + 5.0 * this.nextOffspring[i]!;
      }

      // JS Array.prototype.sort is guaranteed stable since ES2019; we sort a slice of candOrder
      // using an in-place merge/tim-like stable insertion/sort over indices, or fast merge sort
      // with zero allocations. Wait: candOrder is small (<= 240 typically); let's use a fast
      // stable descending sort over nextOrder without allocating!
      this.stableSortCandidatesDesc(nextCount);

      const eliteCount = Math.trunc(maxAgents * 0.8);
      const driftSlots = maxAgents - eliteCount;
      const remCount = nextCount - eliteCount;

      if (driftSlots > 0 && remCount > driftSlots) {
        this.rng.sampleInPlace(this.candOrder, eliteCount, remCount, driftSlots);
      }

      this.keepMask.fill(0, 0, nextCount);
      for (let s = 0; s < maxAgents; s++) {
        this.keepMask[this.candOrder[s]!] = 1;
      }

      // Attribute carrying-capacity culling to deathsByKind (observation-only)
      for (let i = 0; i < nextCount; i++) {
        if (this.keepMask[i] === 0) {
          deaths += 1;
          deathsByKind[this.nextKind[i] as KindId] += 1;
        }
      }

      // Copy selected survivors back into primary buffers [0..maxAgents)
      for (let s = 0; s < maxAgents; s++) {
        this.copyNextToActive(this.candOrder[s]!, s);
      }
      this.agentCount = maxAgents;
    } else {
      // Swap ping-pong buffers in O(1) — zero memory copies!
      this.swapBuffers();
      this.agentCount = nextCount;
    }

    // 5. Advance environment
    this.environment.step(this.rng);

    return {
      actionsTaken,
      energyChanges,
      movements,
      reproductions,
      deaths,
      birthsByKind: {
        truth: birthsByKind[0],
        ui: birthsByKind[1],
        evolving_ui: birthsByKind[2],
      },
      deathsByKind: {
        truth: deathsByKind[0],
        ui: deathsByKind[1],
        evolving_ui: deathsByKind[2],
      },
    };
  }

  /**
   * Stable descending sort of `candOrder[0..count-1]` keyed by `candFitness[idx]`.
   * Uses bottom-up merge sort with `turnOrder` reused as scratch buffer (zero allocations,
   * O(N log N) worst-case, strictly stable over pre-shuffled turn order).
   */
  private stableSortCandidatesDesc(count: number): void {
    const src = this.candOrder;
    const tmp = this.turnOrder;
    const fit = this.candFitness;

    let width = 1;
    let fromSrc = true;
    while (width < count) {
      const a = fromSrc ? src : tmp;
      const b = fromSrc ? tmp : src;

      for (let left = 0; left < count; left += 2 * width) {
        const mid = Math.min(left + width, count);
        const right = Math.min(left + 2 * width, count);
        let i = left;
        let j = mid;
        let k = left;
        while (i < mid && j < right) {
          // `>=` preserves stability (left wins ties)
          if (fit[a[i]!]! >= fit[a[j]!]!) {
            b[k++] = a[i++]!;
          } else {
            b[k++] = a[j++]!;
          }
        }
        while (i < mid) b[k++] = a[i++]!;
        while (j < right) b[k++] = a[j++]!;
      }

      fromSrc = !fromSrc;
      width *= 2;
    }

    if (!fromSrc) {
      for (let i = 0; i < count; i++) {
        src[i] = tmp[i]!;
      }
    }
  }

  private writeNewbornToNext(
    dst: number,
    offKind: number,
    ax: number,
    ay: number,
    reproCost: number,
    parentSlot: number,
    parentKind: number,
    mutRate: number,
  ): void {
    const K = this.maxCategories;
    this.nextIdNum[dst] = this.nextAgentUid++;
    this.nextKind[dst] = offKind;
    this.nextX[dst] = ax;
    this.nextY[dst] = ay;
    this.nextEnergy[dst] = reproCost;
    this.nextAge[dst] = 0;
    this.nextOffspring[dst] = 0;
    this.nextCumGain[dst] = 0;
    this.nextLastAction[dst] = ACTION_NONE;
    this.nextLastDecisionCat[dst] = -1;
    this.nextLastEnergyChange[dst] = 0;
    this.nextHasLastRecord[dst] = 0;

    const lBase = dst * K;
    for (let c = 0; c < K; c++) {
      this.nextLearnedMean[lBase + c] = 0;
      this.nextLearnedCount[lBase + c] = 0;
    }

    if (offKind === 2) {
      if (parentKind === 2) {
        // Inherit & mutate parent's bands
        const pCount = this.bandCount[parentSlot]!;
        let count = pCount;
        const pBase = parentSlot * MAX_EVO_BANDS * 2;
        const dBase = dst * MAX_EVO_BANDS * 2;
        for (let b = 0; b < pCount; b++) {
          let lo = this.bands[pBase + b * 2]!;
          let hi = this.bands[pBase + b * 2 + 1]!;
          if (this.rng.nextFloat() < mutRate * 3) {
            lo = Math.max(0, Math.min(255 - MIN_EVO_BAND_WIDTH, lo + this.rng.randInt(-16, 16)));
            hi = Math.max(lo + MIN_EVO_BAND_WIDTH, Math.min(255, hi + this.rng.randInt(-16, 16)));
          }
          this.nextBands[dBase + b * 2] = lo;
          this.nextBands[dBase + b * 2 + 1] = hi;
        }
        // Add or drop a band
        if (this.rng.nextFloat() < mutRate && count < MAX_EVO_BANDS) {
          const lo = this.rng.randInt(0, 240);
          const hi = Math.min(255, lo + this.rng.randInt(8, 64));
          this.nextBands[dBase + count * 2] = lo;
          this.nextBands[dBase + count * 2 + 1] = hi;
          count += 1;
        } else if (this.rng.nextFloat() < mutRate && count > 1) {
          const dropIdx = this.rng.randBelow(count);
          for (let b = dropIdx; b < count - 1; b++) {
            this.nextBands[dBase + b * 2] = this.nextBands[dBase + (b + 1) * 2]!;
            this.nextBands[dBase + b * 2 + 1] = this.nextBands[dBase + (b + 1) * 2 + 1]!;
          }
          count -= 1;
        }
        this.nextBandCount[dst] = count;
      } else {
        // Mutated-in evolving_ui gets fresh random bands
        this.initRandomBands(this.nextBands, this.nextBandCount, dst, 2);
      }
    } else {
      this.nextBandCount[dst] = 0;
    }
  }

  private copyActiveToNext(src: number, dst: number): void {
    const K = this.maxCategories;
    this.nextIdNum[dst] = this.idNum[src]!;
    this.nextKind[dst] = this.kind[src]!;
    this.nextX[dst] = this.x[src]!;
    this.nextY[dst] = this.y[src]!;
    this.nextEnergy[dst] = this.energy[src]!;
    this.nextAge[dst] = this.age[src]!;
    this.nextOffspring[dst] = this.totalOffspring[src]!;
    this.nextCumGain[dst] = this.cumulativeGain[src]!;
    this.nextLastAction[dst] = this.lastAction[src]!;
    this.nextLastDecisionCat[dst] = this.lastDecisionCat[src]!;
    this.nextLastEnergyChange[dst] = this.lastEnergyChange[src]!;
    this.nextHasLastRecord[dst] = this.hasLastRecord[src]!;

    const sBase = src * K;
    const dBase = dst * K;
    for (let c = 0; c < K; c++) {
      this.nextLearnedMean[dBase + c] = this.learnedMean[sBase + c]!;
      this.nextLearnedCount[dBase + c] = this.learnedCount[sBase + c]!;
    }

    const bc = this.bandCount[src]!;
    this.nextBandCount[dst] = bc;
    if (bc > 0) {
      const sb = src * MAX_EVO_BANDS * 2;
      const db = dst * MAX_EVO_BANDS * 2;
      for (let b = 0; b < bc * 2; b++) {
        this.nextBands[db + b] = this.bands[sb + b]!;
      }
    }
  }

  private copyNextToActive(src: number, dst: number): void {
    const K = this.maxCategories;
    this.idNum[dst] = this.nextIdNum[src]!;
    this.kind[dst] = this.nextKind[src]!;
    this.x[dst] = this.nextX[src]!;
    this.y[dst] = this.nextY[src]!;
    this.energy[dst] = this.nextEnergy[src]!;
    this.age[dst] = this.nextAge[src]!;
    this.totalOffspring[dst] = this.nextOffspring[src]!;
    this.cumulativeGain[dst] = this.nextCumGain[src]!;
    this.lastAction[dst] = this.nextLastAction[src]!;
    this.lastDecisionCat[dst] = this.nextLastDecisionCat[src]!;
    this.lastEnergyChange[dst] = this.nextLastEnergyChange[src]!;
    this.hasLastRecord[dst] = this.nextHasLastRecord[src]!;

    const sBase = src * K;
    const dBase = dst * K;
    for (let c = 0; c < K; c++) {
      this.learnedMean[dBase + c] = this.nextLearnedMean[sBase + c]!;
      this.learnedCount[dBase + c] = this.nextLearnedCount[sBase + c]!;
    }

    const bc = this.nextBandCount[src]!;
    this.bandCount[dst] = bc;
    if (bc > 0) {
      const sb = src * MAX_EVO_BANDS * 2;
      const db = dst * MAX_EVO_BANDS * 2;
      for (let b = 0; b < bc * 2; b++) {
        this.bands[db + b] = this.nextBands[sb + b]!;
      }
    }
  }

  private swapBuffers(): void {
    [this.idNum, this.nextIdNum] = [this.nextIdNum, this.idNum];
    [this.kind, this.nextKind] = [this.nextKind, this.kind];
    [this.x, this.nextX] = [this.nextX, this.x];
    [this.y, this.nextY] = [this.nextY, this.y];
    [this.energy, this.nextEnergy] = [this.nextEnergy, this.energy];
    [this.age, this.nextAge] = [this.nextAge, this.age];
    [this.totalOffspring, this.nextOffspring] = [this.nextOffspring, this.totalOffspring];
    [this.cumulativeGain, this.nextCumGain] = [this.nextCumGain, this.cumulativeGain];
    [this.learnedMean, this.nextLearnedMean] = [this.nextLearnedMean, this.learnedMean];
    [this.learnedCount, this.nextLearnedCount] = [this.nextLearnedCount, this.learnedCount];
    [this.bands, this.nextBands] = [this.nextBands, this.bands];
    [this.bandCount, this.nextBandCount] = [this.nextBandCount, this.bandCount];
    [this.lastAction, this.nextLastAction] = [this.nextLastAction, this.lastAction];
    [this.lastDecisionCat, this.nextLastDecisionCat] = [
      this.nextLastDecisionCat,
      this.lastDecisionCat,
    ];
    [this.lastEnergyChange, this.nextLastEnergyChange] = [
      this.nextLastEnergyChange,
      this.lastEnergyChange,
    ];
    [this.hasLastRecord, this.nextHasLastRecord] = [this.nextHasLastRecord, this.hasLastRecord];
  }

  countByKind(): Record<AgentKind, number> {
    let t = 0;
    let u = 0;
    let e = 0;
    for (let i = 0; i < this.agentCount; i++) {
      const k = this.kind[i]!;
      if (k === 0) t++;
      else if (k === 1) u++;
      else e++;
    }
    return { truth: t, ui: u, evolving_ui: e };
  }

  /**
   * Pure read: mean per-agent band recall of active evolving_ui agents against
   * current true payoff good bands (deduplicating overlapping intervals).
   */
  evolvingBandRecall(): number | null {
    const goodLut = this.environment.goodLut;
    let nGood = 0;
    for (let w = 0; w < 256; w++) {
      if (goodLut[w] === 1) nGood++;
    }
    let evoAgents = 0;
    let recallSum = 0;
    for (let i = 0; i < this.agentCount; i++) {
      if (this.kind[i] !== 2) continue;
      evoAgents++;
      if (nGood === 0) continue;
      const bc = this.bandCount[i]!;
      const base = i * MAX_EVO_BANDS * 2;
      let hit = 0;
      for (let w = 0; w < 256; w++) {
        if (goodLut[w] !== 1) continue;
        for (let b = 0; b < bc; b++) {
          if (w >= this.bands[base + b * 2]! && w <= this.bands[base + b * 2 + 1]!) {
            hit++;
            break;
          }
        }
      }
      recallSum += hit / nGood;
    }
    if (evoAgents === 0) return null;
    return recallSum / evoAgents;
  }

  /** Run the full simulation synchronously (used by tests & Worker Pool). */
  run(maxSteps?: number): SimulationRunResult {
    const targetSteps = maxSteps ?? this.config.num_steps;
    const t0 = performance.now();
    let stepsExecuted = 0;
    for (let step = 0; step < targetSteps; step++) {
      this.runOneStep(step);
      stepsExecuted += 1;
      if (this.agentCount === 0) {
        break;
      }
    }
    const elapsedMs = Math.max(0.001, performance.now() - t0);
    return {
      totalSteps: stepsExecuted,
      totalTimeMs: elapsedMs,
      stepsPerSecond: (stepsExecuted / elapsedMs) * 1000,
      finalPopulation: this.agentCount,
      finalCounts: this.countByKind(),
      extinction: this.agentCount === 0,
      evolvingRecall: this.evolvingBandRecall(),
    };
  }

  /** Helper returning a clean copy of the validated config. */
  getConfigCopy(): SimulationConfig {
    return cloneConfig(this.config);
  }

  getKindName(slot: number): AgentKind {
    return ID_TO_KIND[this.kind[slot]!]!;
  }
}

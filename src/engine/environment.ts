import { buildGoodLut, getGoodBands } from "./payoff";
import type { SeededRng } from "./prng";
import type { Band, SimulationConfig } from "./types";

/**
 * 2D toroidal grid environment using contiguous Uint8Array storage for L2 cache locality.
 */
export class EnvironmentCore {
  readonly gridSize: number;
  readonly cellCount: number;
  readonly grid: Uint8Array;
  readonly agentCounts: Uint16Array;
  readonly goodLut: Uint8Array;
  stepCount = 0;

  meanTrueState = 0;
  stdTrueState = 0;
  foodCells = 0;
  dangerousCells = 0;

  private activeBands: Band[] = [];
  private readonly config: SimulationConfig;

  constructor(config: SimulationConfig, rng: SeededRng) {
    this.config = config;
    this.gridSize = config.grid_size;
    this.cellCount = this.gridSize * this.gridSize;
    this.grid = new Uint8Array(this.cellCount);
    this.agentCounts = new Uint16Array(this.cellCount);
    this.goodLut = new Uint8Array(256);
    this.reset(rng);
  }

  reset(rng: SeededRng): void {
    this.stepCount = 0;
    for (let i = 0; i < this.cellCount; i++) {
      this.grid[i] = rng.randInt(0, 255);
    }
    this.agentCounts.fill(0);
    this.refreshBands();
    this.updateStats();
  }

  refreshBands(): readonly Band[] {
    this.activeBands = getGoodBands(this.config, this.stepCount);
    buildGoodLut(this.activeBands, this.goodLut);
    return this.activeBands;
  }

  getActiveBands(): readonly Band[] {
    return this.activeBands;
  }

  getCellValue(x: number, y: number): number {
    const n = this.gridSize;
    const wx = ((x % n) + n) % n;
    const wy = ((y % n) + n) % n;
    return this.grid[wx * n + wy]!;
  }

  isGoodCell(x: number, y: number): boolean {
    return this.goodLut[this.getCellValue(x, y)] === 1;
  }

  step(rng: SeededRng): void {
    this.stepCount += 1;
    if ((this.config.payoff.seasonal_drift_period ?? 0) > 0) {
      this.refreshBands();
    }
    this.evolveEnvironment(rng);
  }

  private evolveEnvironment(rng: SeededRng): void {
    const updateFreq = this.config.environment_update_frequency;
    if (updateFreq > 0 && this.stepCount % updateFreq === 0) {
      this.majorEnvironmentalShift(rng);
    }
    if (this.stepCount % 10 === 0) {
      this.minorEnvironmentalDrift(rng);
    }
  }

  private majorEnvironmentalShift(rng: SeededRng): void {
    const vol = this.config.environment_volatility;
    const catFreq = this.config.catastrophe_frequency;
    const n = this.gridSize;

    const basePct = 0.05;
    const maxPct = 0.4;
    const changePct = Math.min(maxPct, Math.max(basePct, basePct + (vol * (maxPct - basePct)) / 2));
    const numChanges = Math.trunc(this.cellCount * changePct);

    const changeType = rng.randBelow(4); // 0=random_walk, 1=patch, 2=gradient, 3=catastrophic

    if (changeType === 0) {
      const maxChange = Math.max(0, Math.trunc(30 * vol));
      for (let i = 0; i < numChanges; i++) {
        const x = rng.randBelow(n);
        const y = rng.randBelow(n);
        const idx = x * n + y;
        const delta = rng.randInt(-maxChange, maxChange);
        const next = this.grid[idx]! + delta;
        this.grid[idx] = next < 0 ? 0 : next > 255 ? 255 : next;
      }
    } else if (changeType === 1) {
      const maxPatches = Math.max(2, Math.min(8, Math.trunc(2 + vol * 3)));
      const numPatches = rng.randInt(2, maxPatches);
      const maxPatchSize = Math.max(2, Math.min(6, Math.trunc(2 + vol * 2)));
      const blendLo = Math.max(0, Math.min(1, 0.3 * vol));
      const blendHi = Math.max(blendLo, Math.min(1, 0.8 * vol));

      for (let p = 0; p < numPatches; p++) {
        const cx = rng.randBelow(n);
        const cy = rng.randBelow(n);
        const radius = rng.randInt(2, maxPatchSize);
        const r2 = radius * radius;
        const patchValue = rng.randInt(0, 255);

        for (let dx = -radius; dx <= radius; dx++) {
          for (let dy = -radius; dy <= radius; dy++) {
            if (dx * dx + dy * dy <= r2) {
              const x = (((cx + dx) % n) + n) % n;
              const y = (((cy + dy) % n) + n) % n;
              const idx = x * n + y;
              const blend = rng.uniform(blendLo, blendHi);
              const blended = Math.trunc(this.grid[idx]! * (1 - blend) + patchValue * blend);
              this.grid[idx] = blended < 0 ? 0 : blended > 255 ? 255 : blended;
            }
          }
        }
      }
    } else if (changeType === 2) {
      const dir = rng.randBelow(3); // 0=horizontal, 1=vertical, 2=diagonal
      const intensity = vol * rng.uniform(0.5, 2.0);
      const invN = 1 / n;
      const inv2N = 1 / (2 * n);

      for (let x = 0; x < n; x++) {
        const row = x * n;
        for (let y = 0; y < n; y++) {
          const factor =
            dir === 0
              ? x * invN * intensity
              : dir === 1
                ? y * invN * intensity
                : (x + y) * inv2N * intensity;
          const delta = Math.trunc((factor - 0.5) * 60 * vol);
          const idx = row + y;
          const next = this.grid[idx]! + delta;
          this.grid[idx] = next < 0 ? 0 : next > 255 ? 255 : next;
        }
      }
    } else if (rng.nextFloat() < catFreq) {
      const affectedPct = Math.min(1.0, Math.max(0.0, rng.uniform(0.2, 0.6) * vol));
      const affectedCells = Math.trunc(this.cellCount * affectedPct);
      const catType = rng.randBelow(3); // 0=drought, 1=abundance, 2=chaos
      const droughtHi = Math.max(0, Math.min(255, Math.trunc(80 * vol)));
      const abundanceLo = Math.max(0, Math.min(255, Math.trunc(255 - 75 * vol)));

      for (let i = 0; i < affectedCells; i++) {
        const x = rng.randBelow(n);
        const y = rng.randBelow(n);
        const idx = x * n + y;
        if (catType === 0) {
          this.grid[idx] = rng.randInt(0, droughtHi);
        } else if (catType === 1) {
          this.grid[idx] = rng.randInt(abundanceLo, 255);
        } else {
          this.grid[idx] = rng.randInt(0, 255);
        }
      }
    }

    this.updateStats();
  }

  private minorEnvironmentalDrift(rng: SeededRng): void {
    const vol = this.config.environment_volatility;
    const basePct = 0.005;
    const maxPct = 0.03;
    const changePct = Math.min(maxPct, Math.max(basePct, basePct + (vol * (maxPct - basePct)) / 2));
    const numChanges = Math.max(1, Math.trunc(this.cellCount * changePct));
    const maxDrift = Math.max(0, Math.trunc(5 * vol));
    const n = this.gridSize;

    for (let i = 0; i < numChanges; i++) {
      const x = rng.randBelow(n);
      const y = rng.randBelow(n);
      const idx = x * n + y;
      const delta = rng.randInt(-maxDrift, maxDrift);
      const next = this.grid[idx]! + delta;
      this.grid[idx] = next < 0 ? 0 : next > 255 ? 255 : next;
    }

    if (this.stepCount % 100 === 0) {
      this.updateStats();
    }
  }

  updateStats(): void {
    const n = this.cellCount;
    let sum = 0;
    let food = 0;
    for (let i = 0; i < n; i++) {
      const v = this.grid[i]!;
      sum += v;
      if (this.goodLut[v] === 1) {
        food += 1;
      }
    }
    const mean = n > 0 ? sum / n : 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = this.grid[i]! - mean;
      sq += d * d;
    }
    this.meanTrueState = mean;
    this.stdTrueState = n > 0 ? Math.sqrt(sq / n) : 0;
    this.foodCells = food;
    this.dangerousCells = n - food;
  }
}

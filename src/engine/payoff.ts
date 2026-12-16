import type { Band, SimulationConfig } from "./types";

/**
 * Two separated good bands => a bad-good-bad-good-bad payoff landscape that an
 * order-preserving perception with few categories provably cannot track well.
 */
export const DEFAULT_GOOD_BANDS: readonly Band[] = [
  [48, 80],
  [176, 208],
];

/**
 * Return the active good bands at `step`, applying deterministic sinusoidal
 * seasonal drift when `payoff.seasonal_drift_period > 0`.
 */
export function getGoodBands(
  config: Pick<SimulationConfig, "payoff">,
  step = 0,
): [number, number][] {
  const bands = config.payoff.good_bands;
  const period = config.payoff.seasonal_drift_period ?? 0;
  if (period > 0 && step > 0) {
    const rawAmp = config.payoff.seasonal_drift_amplitude;
    const amplitude = rawAmp === undefined || rawAmp === null ? 20 : rawAmp;
    const offset = Math.trunc(amplitude * Math.sin((2.0 * Math.PI * step) / period));
    return bands.map(([lo, hi]) => {
      const slo = Math.max(0, Math.min(255, Math.trunc(lo) + offset));
      const shi = Math.max(slo, Math.min(255, Math.trunc(hi) + offset));
      return [slo, shi];
    });
  }
  return bands.map(([lo, hi]) => [Math.trunc(lo), Math.trunc(hi)]);
}

/** Populate a 256-entry 0/1 lookup table for fast O(1) cell goodness checks. */
export function buildGoodLut(
  bands: readonly Band[],
  out: Uint8Array = new Uint8Array(256),
): Uint8Array {
  out.fill(0);
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i]!;
    const lo = Math.max(0, Math.min(255, band[0]));
    const hi = Math.max(lo, Math.min(255, band[1]));
    for (let w = lo; w <= hi; w++) {
      out[w] = 1;
    }
  }
  return out;
}

/** Populate a 256-entry float32 payoff lookup table for a given step. */
export function buildPayoffLut(
  config: Pick<SimulationConfig, "payoff">,
  step = 0,
  out: Float32Array = new Float32Array(256),
): Float32Array {
  const bands = getGoodBands(config, step);
  const gain = config.payoff.energy_gain_food;
  const loss = config.payoff.energy_loss_danger;
  out.fill(-loss);
  for (let i = 0; i < bands.length; i++) {
    const [lo, hi] = bands[i]!;
    for (let w = lo; w <= hi; w++) {
      out[w] = gain;
    }
  }
  return out;
}

export function isGoodInBands(trueState: number, bands: readonly Band[]): boolean {
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i]!;
    if (trueState >= band[0] && trueState <= band[1]) {
      return true;
    }
  }
  return false;
}

export function isGood(
  trueState: number,
  config: Pick<SimulationConfig, "payoff">,
  step = 0,
): boolean {
  return isGoodInBands(trueState, getGoodBands(config, step));
}

export function worldPayoff(
  trueState: number,
  config: Pick<SimulationConfig, "payoff">,
  step = 0,
): number {
  return isGood(trueState, config, step)
    ? config.payoff.energy_gain_food
    : -config.payoff.energy_loss_danger;
}

/**
 * Exact order-preserving magnitude bin formula matching TruthAgent.perceive:
 * `min(bins - 1, Math.floor((w * bins) / 256))`.
 */
export function truthBinIndex(trueState: number, truthBins: number): number {
  const bins = Math.max(2, Math.trunc(truthBins));
  return Math.min(bins - 1, Math.floor((trueState * bins) / 256));
}

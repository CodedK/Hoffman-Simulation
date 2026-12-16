import { DEFAULT_GOOD_BANDS } from "./payoff";
import { AGENT_TYPES_ORDERED, type AgentKind, type SimulationConfig } from "./types";

const KNOWN_AGENT_TYPES = new Set<string>(AGENT_TYPES_ORDERED);

export const DEFAULT_CONFIG: SimulationConfig = {
  grid_size: 20,
  num_agents: 60,
  num_steps: 20000,
  max_agents: 120,
  seed: 42,
  energy_loss_move: 1,
  reproduction_energy_threshold: 150,
  reproduction_energy_cost: 50,
  mutation_rate: 0.05,
  exploration_rate: 0.1,
  decision_epsilon: 0.5,
  initial_agent_types: ["truth", "ui", "evolving_ui"],
  mutation_respects_initial_types: false,
  payoff: {
    good_bands: DEFAULT_GOOD_BANDS.map(([lo, hi]) => [lo, hi]),
    energy_gain_food: 10,
    energy_loss_danger: 8,
    noise: 0.5,
    seasonal_drift_period: null,
    seasonal_drift_amplitude: null,
  },
  perception: {
    truth_bins: 8,
    truth_cost: 0.5,
    ui_cost: 0.0,
  },
  environment_update_frequency: 500,
  environment_volatility: 0.5,
  catastrophe_frequency: 0.2,
};

function isStrictInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cloneConfig(config: SimulationConfig): SimulationConfig {
  return {
    ...config,
    initial_agent_types: [...config.initial_agent_types],
    payoff: {
      ...config.payoff,
      good_bands: config.payoff.good_bands.map(([lo, hi]) => [lo, hi]),
    },
    perception: {
      ...config.perception,
    },
  };
}

/**
 * Validate and normalize an untrusted or partial configuration object at the
 * system boundary. Fully backward-compatible with legacy Python `config.json`.
 */
export function validateConfig(raw: unknown): SimulationConfig {
  if (!isRecord(raw)) {
    throw new Error(`Config must be a JSON object, got ${typeof raw}`);
  }

  for (const section of ["payoff", "perception", "logging", "visualization"] as const) {
    if (section in raw && raw[section] !== undefined && !isRecord(raw[section])) {
      throw new Error(`Config '${section}' must be an object`);
    }
  }

  const requiredPositive = ["grid_size", "num_agents", "num_steps", "max_agents"] as const;
  for (const key of requiredPositive) {
    if (!(key in raw)) {
      throw new Error(`Missing required config key: '${key}'`);
    }
    const val = raw[key];
    if (!isStrictInt(val) || val <= 0) {
      throw new Error(`Config '${key}' must be a positive integer, got ${String(val)}`);
    }
  }

  const grid_size = raw.grid_size as number;
  const num_agents = raw.num_agents as number;
  const num_steps = raw.num_steps as number;
  const max_agents = raw.max_agents as number;

  if (num_agents > max_agents) {
    throw new Error(`num_agents (${num_agents}) must not exceed max_agents (${max_agents})`);
  }

  let seed: number | null = null;
  if ("seed" in raw && raw.seed !== null && raw.seed !== undefined) {
    if (!isStrictInt(raw.seed)) {
      throw new Error(`Config 'seed' must be an integer or null, got ${String(raw.seed)}`);
    }
    seed = raw.seed;
  }

  const reproThresh =
    raw.reproduction_energy_threshold ?? DEFAULT_CONFIG.reproduction_energy_threshold;
  const reproCost = raw.reproduction_energy_cost ?? DEFAULT_CONFIG.reproduction_energy_cost;
  if (!isFiniteNumber(reproThresh) || reproThresh <= 0) {
    throw new Error(
      `Config 'reproduction_energy_threshold' must be a positive number, got ${String(reproThresh)}`,
    );
  }
  if (!isFiniteNumber(reproCost) || reproCost <= 0) {
    throw new Error(
      `Config 'reproduction_energy_cost' must be a positive number, got ${String(reproCost)}`,
    );
  }

  const energyLossMove = raw.energy_loss_move ?? DEFAULT_CONFIG.energy_loss_move;
  const decisionEpsilon = raw.decision_epsilon ?? DEFAULT_CONFIG.decision_epsilon;
  if (!isFiniteNumber(energyLossMove) || energyLossMove < 0) {
    throw new Error(
      `Config 'energy_loss_move' must be a non-negative number, got ${String(energyLossMove)}`,
    );
  }
  if (!isFiniteNumber(decisionEpsilon) || decisionEpsilon < 0) {
    throw new Error(
      `Config 'decision_epsilon' must be a non-negative number, got ${String(decisionEpsilon)}`,
    );
  }

  const mutationRate = raw.mutation_rate ?? DEFAULT_CONFIG.mutation_rate;
  const explorationRate = raw.exploration_rate ?? DEFAULT_CONFIG.exploration_rate;
  if (!isFiniteNumber(mutationRate) || mutationRate < 0 || mutationRate > 1) {
    throw new Error(`Config 'mutation_rate' must be in [0, 1], got ${String(mutationRate)}`);
  }
  if (!isFiniteNumber(explorationRate) || explorationRate < 0 || explorationRate > 1) {
    throw new Error(`Config 'exploration_rate' must be in [0, 1], got ${String(explorationRate)}`);
  }

  const catFreq = raw.catastrophe_frequency ?? DEFAULT_CONFIG.catastrophe_frequency;
  if (!isFiniteNumber(catFreq) || catFreq < 0 || catFreq > 1) {
    throw new Error(`Config 'catastrophe_frequency' must be in [0, 1], got ${String(catFreq)}`);
  }

  const envUpdateFreq =
    raw.environment_update_frequency ?? DEFAULT_CONFIG.environment_update_frequency;
  if (!isStrictInt(envUpdateFreq) || envUpdateFreq <= 0) {
    throw new Error(
      `Config 'environment_update_frequency' must be a positive integer, got ${String(envUpdateFreq)}`,
    );
  }

  const envVolatility = raw.environment_volatility ?? DEFAULT_CONFIG.environment_volatility;
  if (!isFiniteNumber(envVolatility) || envVolatility < 0) {
    throw new Error(
      `Config 'environment_volatility' must be a non-negative number, got ${String(envVolatility)}`,
    );
  }

  const rawTypes = raw.initial_agent_types ?? DEFAULT_CONFIG.initial_agent_types;
  if (!Array.isArray(rawTypes) || rawTypes.length === 0) {
    throw new Error("Config 'initial_agent_types' must be a non-empty array of agent kinds");
  }
  const initial_agent_types: AgentKind[] = [];
  for (const t of rawTypes) {
    if (typeof t !== "string" || !KNOWN_AGENT_TYPES.has(t)) {
      throw new Error(`Unknown agent type in initial_agent_types: ${String(t)}`);
    }
    initial_agent_types.push(t as AgentKind);
  }

  const rawMutationRespects = raw.mutation_respects_initial_types ?? false;
  if (typeof rawMutationRespects !== "boolean") {
    throw new Error("Config 'mutation_respects_initial_types' must be a boolean");
  }

  // Perception section
  const percRaw = isRecord(raw.perception) ? raw.perception : {};
  const truthBins = percRaw.truth_bins ?? DEFAULT_CONFIG.perception.truth_bins;
  if (!isStrictInt(truthBins) || truthBins < 2 || truthBins > 64) {
    throw new Error(
      `Config 'perception.truth_bins' must be an integer in [2, 64], got ${String(truthBins)}`,
    );
  }
  const truthCost = percRaw.truth_cost ?? DEFAULT_CONFIG.perception.truth_cost;
  const uiCost = percRaw.ui_cost ?? DEFAULT_CONFIG.perception.ui_cost;
  if (!isFiniteNumber(truthCost) || truthCost < 0) {
    throw new Error(
      `Config 'perception.truth_cost' must be a non-negative number, got ${String(truthCost)}`,
    );
  }
  if (!isFiniteNumber(uiCost) || uiCost < 0) {
    throw new Error(
      `Config 'perception.ui_cost' must be a non-negative number, got ${String(uiCost)}`,
    );
  }

  // Payoff section
  const payoffRaw = isRecord(raw.payoff) ? raw.payoff : {};
  const gain =
    payoffRaw.energy_gain_food ?? raw.energy_gain_food ?? DEFAULT_CONFIG.payoff.energy_gain_food;
  const loss =
    payoffRaw.energy_loss_danger ??
    raw.energy_loss_danger ??
    DEFAULT_CONFIG.payoff.energy_loss_danger;
  if (!isFiniteNumber(gain) || gain <= 0) {
    throw new Error(
      `Config 'payoff.energy_gain_food' must be a positive number, got ${String(gain)}`,
    );
  }
  if (!isFiniteNumber(loss) || loss < 0) {
    throw new Error(
      `Config 'payoff.energy_loss_danger' must be a non-negative number, got ${String(loss)}`,
    );
  }

  const noise = payoffRaw.noise ?? DEFAULT_CONFIG.payoff.noise;
  if (!isFiniteNumber(noise) || noise < 0) {
    throw new Error(`Config 'payoff.noise' must be a non-negative number, got ${String(noise)}`);
  }

  let seasonalPeriod: number | null = null;
  if (
    "seasonal_drift_period" in payoffRaw &&
    payoffRaw.seasonal_drift_period !== null &&
    payoffRaw.seasonal_drift_period !== undefined
  ) {
    if (!isFiniteNumber(payoffRaw.seasonal_drift_period) || payoffRaw.seasonal_drift_period < 0) {
      throw new Error(
        `Config 'payoff.seasonal_drift_period' must be a non-negative number, got ${String(payoffRaw.seasonal_drift_period)}`,
      );
    }
    seasonalPeriod = payoffRaw.seasonal_drift_period;
  }

  let seasonalAmp: number | null = null;
  if (
    "seasonal_drift_amplitude" in payoffRaw &&
    payoffRaw.seasonal_drift_amplitude !== null &&
    payoffRaw.seasonal_drift_amplitude !== undefined
  ) {
    if (
      !isFiniteNumber(payoffRaw.seasonal_drift_amplitude) ||
      payoffRaw.seasonal_drift_amplitude < 0
    ) {
      throw new Error(
        `Config 'payoff.seasonal_drift_amplitude' must be a non-negative number, got ${String(payoffRaw.seasonal_drift_amplitude)}`,
      );
    }
    seasonalAmp = payoffRaw.seasonal_drift_amplitude;
  }

  const rawBands =
    "good_bands" in payoffRaw
      ? payoffRaw.good_bands
      : DEFAULT_GOOD_BANDS.map(([lo, hi]) => [lo, hi]);
  if (!Array.isArray(rawBands) || rawBands.length === 0) {
    throw new Error("payoff.good_bands must contain at least one [low, high] band");
  }
  const good_bands: [number, number][] = [];
  for (const band of rawBands) {
    if (!Array.isArray(band) || band.length !== 2) {
      throw new Error(`Invalid good band ${JSON.stringify(band)}; expected [low, high] pair`);
    }
    const [lo, hi] = band as [unknown, unknown];
    if (!isStrictInt(lo) || !isStrictInt(hi) || lo < 0 || hi > 255 || lo > hi) {
      throw new Error(
        `Invalid good band [${String(lo)}, ${String(hi)}]; require integer 0 <= low <= high <= 255`,
      );
    }
    good_bands.push([lo, hi]);
  }

  return {
    grid_size,
    num_agents,
    num_steps,
    max_agents,
    seed,
    energy_loss_move: energyLossMove,
    reproduction_energy_threshold: reproThresh,
    reproduction_energy_cost: reproCost,
    mutation_rate: mutationRate,
    exploration_rate: explorationRate,
    decision_epsilon: decisionEpsilon,
    initial_agent_types,
    mutation_respects_initial_types: rawMutationRespects,
    payoff: {
      good_bands,
      energy_gain_food: gain,
      energy_loss_danger: loss,
      noise,
      seasonal_drift_period: seasonalPeriod,
      seasonal_drift_amplitude: seasonalAmp,
    },
    perception: {
      truth_bins: truthBins,
      truth_cost: truthCost,
      ui_cost: uiCost,
    },
    environment_update_frequency: envUpdateFreq,
    environment_volatility: envVolatility,
    catastrophe_frequency: catFreq,
  };
}

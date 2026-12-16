export type AgentKind = "truth" | "ui" | "evolving_ui";

export const AGENT_TYPES_ORDERED = ["truth", "ui", "evolving_ui"] as const;

export type KindId = 0 | 1 | 2;

export const KIND_TO_ID: Readonly<Record<AgentKind, KindId>> = {
  truth: 0,
  ui: 1,
  evolving_ui: 2,
};

export const ID_TO_KIND: readonly AgentKind[] = AGENT_TYPES_ORDERED;

export type ActionName = "explore" | "stay" | "move";

export const ACTION_EXPLORE = 0;
export const ACTION_STAY = 1;
export const ACTION_MOVE = 2;
export const ACTION_NONE = 255;

export const ACTION_ID_TO_NAME: Readonly<Record<number, ActionName>> = {
  [ACTION_EXPLORE]: "explore",
  [ACTION_STAY]: "stay",
  [ACTION_MOVE]: "move",
};

export type Band = readonly [number, number];

export interface PayoffConfig {
  good_bands: [number, number][];
  energy_gain_food: number;
  energy_loss_danger: number;
  noise: number;
  seasonal_drift_period?: number | null;
  seasonal_drift_amplitude?: number | null;
}

export interface PerceptionConfig {
  truth_bins: number;
  truth_cost: number;
  ui_cost: number;
}

export interface SimulationConfig {
  grid_size: number;
  num_agents: number;
  num_steps: number;
  max_agents: number;
  seed: number | null;
  energy_loss_move: number;
  reproduction_energy_threshold: number;
  reproduction_energy_cost: number;
  mutation_rate: number;
  exploration_rate: number;
  decision_epsilon: number;
  initial_agent_types: AgentKind[];
  mutation_respects_initial_types: boolean;
  payoff: PayoffConfig;
  perception: PerceptionConfig;
  environment_update_frequency: number;
  environment_volatility: number;
  catastrophe_frequency: number;
}

export interface RulesSnapshot {
  readonly truthBins: number;
  readonly truthCost: number;
  readonly uiCost: number;
  readonly energyGainFood: number;
  readonly energyLossDanger: number;
  readonly energyLossMove: number;
  readonly decisionEpsilon: number;
  readonly explorationRate: number;
  readonly goodBands: readonly Band[];
  readonly initialShares: readonly (readonly [AgentKind, number])[];
}

export interface LearnedEntry {
  readonly category: string;
  readonly mean: number;
  readonly count: number;
}

export interface AgentSnapshot {
  readonly agentId: string;
  readonly kind: AgentKind;
  readonly x: number;
  readonly y: number;
  readonly energy: number;
  readonly age: number;
  readonly totalOffspring: number;
  readonly cumulativeGain: number;
  readonly perceivedCategory: string;
  readonly perceptionCost: number;
  readonly confidence: number;
  readonly learnedEstimate: number | null;
  readonly learnedCount: number;
  readonly lastAction: ActionName | null;
  readonly decisionCategory: string | null;
  readonly decisionEstimate: number | null;
  readonly bands: readonly Band[] | null;
  readonly lastEnergyChange: number | null;
  readonly learnedTable: readonly LearnedEntry[];
}

export interface EnvironmentSnapshot {
  readonly gridSize: number;
  /** Row-major flat grid indexed as x * gridSize + y */
  readonly trueStates: Uint8Array;
  readonly goodBands: readonly Band[];
  readonly meanTrueState: number;
  readonly stdTrueState: number;
  readonly foodCells: number;
  readonly dangerousCells: number;
}

export interface StepStats {
  readonly actionsTaken: number;
  readonly energyChanges: number;
  readonly movements: number;
  readonly reproductions: number;
  readonly deaths: number;
  readonly birthsByKind: Readonly<Record<AgentKind, number>>;
  readonly deathsByKind: Readonly<Record<AgentKind, number>>;
}

export interface StepMetrics {
  readonly step: number;
  readonly population: number;
  readonly counts: Readonly<Record<AgentKind, number>>;
  readonly meanEnergy: number;
  readonly births: number;
  readonly deaths: number;
  readonly reproductions: number;
  readonly movements: number;
  readonly birthsByKind: Readonly<Record<AgentKind, number>>;
  readonly deathsByKind: Readonly<Record<AgentKind, number>>;
}

export interface SimulationSnapshot {
  readonly step: number;
  readonly environment: EnvironmentSnapshot;
  readonly agents: readonly AgentSnapshot[];
  readonly metrics: StepMetrics;
  readonly rules: RulesSnapshot;
}

export interface SimulationRunResult {
  readonly totalSteps: number;
  readonly totalTimeMs: number;
  readonly stepsPerSecond: number;
  readonly finalPopulation: number;
  readonly finalCounts: Readonly<Record<AgentKind, number>>;
  readonly extinction: boolean;
  readonly evolvingRecall: number | null;
}

import { getGoodBands, isGoodInBands } from "./payoff";
import { type HoffmanSimulation, MAX_EVO_BANDS } from "./simulation";
import {
  ACTION_ID_TO_NAME,
  AGENT_TYPES_ORDERED,
  type AgentKind,
  type AgentSnapshot,
  type Band,
  type EnvironmentSnapshot,
  type LearnedEntry,
  type RulesSnapshot,
  type SimulationConfig,
  type SimulationSnapshot,
  type StepMetrics,
  type StepStats,
} from "./types";

function computeInitialShares(config: SimulationConfig): readonly (readonly [AgentKind, number])[] {
  const types = config.initial_agent_types.length
    ? config.initial_agent_types
    : [...AGENT_TYPES_ORDERED];
  const n = types.length;
  return AGENT_TYPES_ORDERED.map((kind) => {
    let count = 0;
    for (const t of types) {
      if (t === kind) count++;
    }
    return [kind, count / n] as const;
  });
}

/** Pure config read producing an immutable RulesSnapshot at `step`. */
export function buildRules(config: SimulationConfig, step = 0): RulesSnapshot {
  const bands: readonly Band[] = getGoodBands(config, step).map(([lo, hi]) => [lo, hi] as const);
  return Object.freeze({
    truthBins: Math.max(2, Math.trunc(config.perception.truth_bins)),
    truthCost: config.perception.truth_cost,
    uiCost: config.perception.ui_cost,
    energyGainFood: config.payoff.energy_gain_food,
    energyLossDanger: config.payoff.energy_loss_danger,
    energyLossMove: config.energy_loss_move,
    decisionEpsilon: config.decision_epsilon,
    explorationRate: config.exploration_rate,
    goodBands: Object.freeze(bands),
    initialShares: Object.freeze(computeInitialShares(config)),
  });
}

/**
 * Pure-read immutable observer snapshot of a live HoffmanSimulation.
 * Consumes ZERO random numbers and NEVER mutates the simulation.
 */
export function buildSnapshot(sim: HoffmanSimulation, stepStats?: StepStats): SimulationSnapshot {
  const env = sim.environment;
  const n = env.gridSize;
  const envStep = env.stepCount;

  // Copy grid into an independent Uint8Array (observer isolation)
  const trueStates = new Uint8Array(env.grid);
  const goodBands: readonly Band[] = getGoodBands(sim.config, envStep).map(
    ([lo, hi]) => [lo, hi] as const,
  );

  let sum = 0;
  let food = 0;
  const cellCount = trueStates.length;
  for (let i = 0; i < cellCount; i++) {
    const v = trueStates[i]!;
    sum += v;
    if (isGoodInBands(v, goodBands)) {
      food++;
    }
  }
  const meanTrueState = cellCount > 0 ? sum / cellCount : 0;
  let sq = 0;
  for (let i = 0; i < cellCount; i++) {
    const d = trueStates[i]! - meanTrueState;
    sq += d * d;
  }
  const stdTrueState = cellCount > 0 ? Math.sqrt(sq / cellCount) : 0;

  const envSnap: EnvironmentSnapshot = Object.freeze({
    gridSize: n,
    trueStates,
    goodBands: Object.freeze(goodBands),
    meanTrueState,
    stdTrueState,
    foodCells: food,
    dangerousCells: cellCount - food,
  });

  const K = sim.maxCategories;
  const agentSnaps: AgentSnapshot[] = [];
  let energySum = 0;
  const counts: Record<AgentKind, number> = { truth: 0, ui: 0, evolving_ui: 0 };

  for (let i = 0; i < sim.agentCount; i++) {
    const kId = sim.kind[i]!;
    const kind = sim.getKindName(i);
    counts[kind] += 1;

    const ax = sim.x[i]!;
    const ay = sim.y[i]!;
    const energy = sim.energy[i]!;
    energySum += energy;

    const w = trueStates[ax * n + ay]!;
    const catId = sim.perceiveCellValue(i, w);
    const perceivedCategory = sim.categoryLabel(kId, catId);
    const perceptionCost = sim.perceptionCostOf(kId);
    const confidence = kId === 0 ? 1.0 : kId === 1 ? 0.9 : 0.7;

    const base = i * K;
    const learnedCount = sim.learnedCount[base + catId]!;
    const learnedEstimate = learnedCount > 0 ? sim.learnedMean[base + catId]! : null;

    const catLimit = kId === 0 ? sim.config.perception.truth_bins : 2;
    const learnedTable: LearnedEntry[] = [];
    for (let c = 0; c < catLimit; c++) {
      const cnt = sim.learnedCount[base + c]!;
      if (cnt > 0) {
        learnedTable.push(
          Object.freeze({
            category: sim.categoryLabel(kId, c),
            mean: sim.learnedMean[base + c]!,
            count: cnt,
          }),
        );
      }
    }
    learnedTable.sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));

    let bands: readonly Band[] | null = null;
    if (kId === 2) {
      const bc = sim.bandCount[i]!;
      const bBase = i * MAX_EVO_BANDS * 2;
      const arr: Band[] = [];
      for (let b = 0; b < bc; b++) {
        arr.push([sim.bands[bBase + b * 2]!, sim.bands[bBase + b * 2 + 1]!] as const);
      }
      bands = Object.freeze(arr);
    }

    const hasRec = sim.hasLastRecord[i] === 1;
    const lastAction = hasRec ? (ACTION_ID_TO_NAME[sim.lastAction[i]!] ?? null) : null;
    const decCatId = hasRec ? sim.lastDecisionCat[i]! : -1;
    const decisionCategory = decCatId >= 0 ? sim.categoryLabel(kId, decCatId) : null;
    const decisionEstimate =
      decCatId >= 0 && sim.learnedCount[base + decCatId]! > 0
        ? sim.learnedMean[base + decCatId]!
        : null;
    const lastEnergyChange = hasRec ? sim.lastEnergyChange[i]! : null;

    agentSnaps.push(
      Object.freeze({
        agentId: `a${sim.idNum[i]!.toString(36)}`,
        kind,
        x: ax,
        y: ay,
        energy,
        age: sim.age[i]!,
        totalOffspring: sim.totalOffspring[i]!,
        cumulativeGain: sim.cumulativeGain[i]!,
        perceivedCategory,
        perceptionCost,
        confidence,
        learnedEstimate,
        learnedCount,
        lastAction,
        decisionCategory,
        decisionEstimate,
        bands,
        lastEnergyChange,
        learnedTable: Object.freeze(learnedTable),
      }),
    );
  }

  const metrics: StepMetrics = Object.freeze({
    step: envStep,
    population: sim.agentCount,
    counts: Object.freeze(counts),
    meanEnergy: sim.agentCount > 0 ? energySum / sim.agentCount : 0,
    births: stepStats?.reproductions ?? 0,
    deaths: stepStats?.deaths ?? 0,
    reproductions: stepStats?.reproductions ?? 0,
    movements: stepStats?.movements ?? 0,
    birthsByKind: Object.freeze({
      truth: stepStats?.birthsByKind.truth ?? 0,
      ui: stepStats?.birthsByKind.ui ?? 0,
      evolving_ui: stepStats?.birthsByKind.evolving_ui ?? 0,
    }),
    deathsByKind: Object.freeze({
      truth: stepStats?.deathsByKind.truth ?? 0,
      ui: stepStats?.deathsByKind.ui ?? 0,
      evolving_ui: stepStats?.deathsByKind.evolving_ui ?? 0,
    }),
  });

  return Object.freeze({
    step: envStep,
    environment: envSnap,
    agents: Object.freeze(agentSnaps),
    metrics,
    rules: buildRules(sim.config, envStep),
  });
}

export function isGoodCell(env: EnvironmentSnapshot, x: number, y: number): boolean {
  const n = env.gridSize;
  const wx = ((x % n) + n) % n;
  const wy = ((y % n) + n) % n;
  return isGoodInBands(env.trueStates[wx * n + wy]!, env.goodBands);
}

export function agentsAt(snap: SimulationSnapshot, x: number, y: number): AgentSnapshot[] {
  return snap.agents.filter((a) => a.x === x && a.y === y);
}

export function agentsOf(snap: SimulationSnapshot, kind: AgentKind): AgentSnapshot[] {
  return snap.agents.filter((a) => a.kind === kind);
}

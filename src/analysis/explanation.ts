import { isGoodInBands, truthBinIndex } from "@/engine/payoff";
import { agentsOf, isGoodCell } from "@/engine/snapshot";
import {
  AGENT_TYPES_ORDERED,
  type AgentKind,
  type AgentSnapshot,
  type Band,
  type RulesSnapshot,
  type SimulationSnapshot,
  type StepMetrics,
} from "@/engine/types";

export const MIN_STEPS_FOR_VERDICT = 40;
export const MIN_SAMPLES_INFORMED = 3;

const ACTION_LABEL: Readonly<Record<string, "exploit" | "avoid" | "explore">> = {
  stay: "exploit",
  move: "avoid",
  explore: "explore",
};

export interface BinPurity {
  readonly label: string;
  readonly lo: number;
  readonly hi: number;
  readonly good: number;
  readonly size: number;
  readonly goodFrac: number;
  readonly isPure: boolean;
}

/**
 * Payoff purity of every truth magnitude bin using the exact same formula as
 * TruthAgent (`truthBinIndex`). Any bin with `0 < goodFrac < 1` aliases food
 * and danger together.
 */
export function truthBinPurity(rules: RulesSnapshot): BinPurity[] {
  const bins = Math.max(2, Math.trunc(rules.truthBins));
  const loArr = new Int32Array(bins).fill(256);
  const hiArr = new Int32Array(bins).fill(-1);
  const sizeArr = new Int32Array(bins);
  const goodArr = new Int32Array(bins);

  for (let w = 0; w < 256; w++) {
    const idx = truthBinIndex(w, bins);
    if (w < loArr[idx]!) loArr[idx] = w;
    if (w > hiArr[idx]!) hiArr[idx] = w;
    sizeArr[idx] = sizeArr[idx]! + 1;
    if (isGoodInBands(w, rules.goodBands)) {
      goodArr[idx] = goodArr[idx]! + 1;
    }
  }

  const out: BinPurity[] = [];
  for (let idx = 0; idx < bins; idx++) {
    const size = sizeArr[idx]!;
    const good = goodArr[idx]!;
    const goodFrac = size > 0 ? good / size : 0;
    out.push({
      label: `t${idx}`,
      lo: size > 0 ? loArr[idx]! : 0,
      hi: size > 0 ? hiArr[idx]! : 0,
      good,
      size,
      goodFrac,
      isPure: goodFrac === 0 || goodFrac === 1,
    });
  }
  return out;
}

/**
 * True when at least one truth magnitude bin is payoff-impure (the measurable
 * perceptual precondition for Fitness-Beats-Truth).
 */
export function fbtPreconditionPresent(rules: RulesSnapshot): boolean {
  return truthBinPurity(rules).some((b) => b.goodFrac > 0 && b.goodFrac < 1);
}

export interface BandOverlap {
  readonly precision: number;
  readonly recall: number;
  readonly jaccard: number;
}

function coverageMask(intervals: readonly Band[]): Uint8Array {
  const mask = new Uint8Array(256);
  for (const [rawLo, rawHi] of intervals) {
    const lo = Math.max(0, Math.trunc(rawLo));
    const hi = Math.min(255, Math.trunc(rawHi));
    for (let w = lo; w <= hi; w++) {
      mask[w] = 1;
    }
  }
  return mask;
}

/** Alignment between an interface's food bands and the true payoff good bands (deduped union). */
export function bandOverlap(bands: readonly Band[], goodBands: readonly Band[]): BandOverlap {
  const pred = coverageMask(bands);
  const good = coverageMask(goodBands);
  let predCount = 0;
  let goodCount = 0;
  let inter = 0;
  let union = 0;

  for (let w = 0; w < 256; w++) {
    const p = pred[w] === 1;
    const g = good[w] === 1;
    if (p) predCount++;
    if (g) goodCount++;
    if (p && g) inter++;
    if (p || g) union++;
  }

  return {
    precision: predCount > 0 ? inter / predCount : 0,
    recall: goodCount > 0 ? inter / goodCount : 0,
    jaccard: union > 0 ? inter / union : 0,
  };
}

/** Population-mean band alignment of live evolving_ui agents, or null when none exist. */
export function evolvingAlignment(snap: SimulationSnapshot): BandOverlap | null {
  const good = snap.rules.goodBands.length > 0 ? snap.rules.goodBands : snap.environment.goodBands;
  const evoAgents = agentsOf(snap, "evolving_ui").filter((a) => a.bands !== null);
  if (evoAgents.length === 0) return null;

  let pSum = 0;
  let rSum = 0;
  let jSum = 0;
  for (const a of evoAgents) {
    const ov = bandOverlap(a.bands!, good);
    pSum += ov.precision;
    rSum += ov.recall;
    jSum += ov.jaccard;
  }
  const n = evoAgents.length;
  return {
    precision: pSum / n,
    recall: rSum / n,
    jaccard: jSum / n,
  };
}

export interface KindStats {
  readonly kind: AgentKind;
  readonly count: number;
  readonly meanEnergy: number;
  readonly meanPerceptionCost: number;
  readonly meanLifetimeCost: number;
  readonly meanNetDelta: number | null;
  readonly meanCumulativeGain: number;
  readonly medianCategories: number;
  readonly exploit: number;
  readonly avoid: number;
  readonly explore: number;
  readonly actionTotal: number;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Per-capita causal aggregates for every known agent kind (never confounded totals). */
export function perKindStats(snap: SimulationSnapshot): KindStats[] {
  return AGENT_TYPES_ORDERED.map((kind) => {
    const agents = agentsOf(snap, kind);
    const n = agents.length;
    let eSum = 0;
    let pCostSum = 0;
    let lifeCostSum = 0;
    let gainSum = 0;
    let deltaSum = 0;
    let deltaCount = 0;
    let exploit = 0;
    let avoid = 0;
    let explore = 0;
    const catCounts: number[] = [];

    for (const a of agents) {
      eSum += a.energy;
      pCostSum += a.perceptionCost;
      lifeCostSum += a.perceptionCost * a.age;
      gainSum += a.cumulativeGain;
      catCounts.push(a.learnedTable.length);

      if (a.lastEnergyChange !== null) {
        deltaSum += a.lastEnergyChange;
        deltaCount++;
      }
      if (a.lastAction !== null) {
        const lbl = ACTION_LABEL[a.lastAction];
        if (lbl === "exploit") exploit++;
        else if (lbl === "avoid") avoid++;
        else if (lbl === "explore") explore++;
      }
    }

    return {
      kind,
      count: n,
      meanEnergy: n > 0 ? eSum / n : 0,
      meanPerceptionCost: n > 0 ? pCostSum / n : 0,
      meanLifetimeCost: n > 0 ? lifeCostSum / n : 0,
      meanNetDelta: deltaCount > 0 ? deltaSum / deltaCount : null,
      meanCumulativeGain: n > 0 ? gainSum / n : 0,
      medianCategories: medianOf(catCounts),
      exploit,
      avoid,
      explore,
      actionTotal: exploit + avoid + explore,
    };
  });
}

export function kindStatsOf(snap: SimulationSnapshot, kind: AgentKind): KindStats {
  return (
    perKindStats(snap).find((ks) => ks.kind === kind) ?? {
      kind,
      count: 0,
      meanEnergy: 0,
      meanPerceptionCost: 0,
      meanLifetimeCost: 0,
      meanNetDelta: null,
      meanCumulativeGain: 0,
      medianCategories: 0,
      exploit: 0,
      avoid: 0,
      explore: 0,
      actionTotal: 0,
    }
  );
}

export interface Trend {
  readonly kind: AgentKind;
  readonly count: number;
  readonly share: number;
  readonly slope: number;
  readonly direction: "growing" | "declining" | "stable" | "extinct";
  readonly qualifier: "early" | "noisy" | "clear";
}

function linearSlopeAndResid(xs: number[], ys: number[]): [number, number] {
  const n = xs.length;
  if (n < 2) return [0, 0];
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i]!;
    my += ys[i]!;
  }
  mx /= n;
  my /= n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx;
    sxx += dx * dx;
    sxy += dx * (ys[i]! - my);
  }
  if (sxx === 0) return [0, 0];

  const slope = sxy / sxx;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const r = ys[i]! - (my + slope * (xs[i]! - mx));
    varSum += r * r;
  }
  return [slope, Math.sqrt(varSum / n)];
}

export function populationTrend(
  history: readonly StepMetrics[],
  kind: AgentKind,
  window = 200,
): Trend {
  if (history.length === 0) {
    return { kind, count: 0, share: 0, slope: 0, direction: "extinct", qualifier: "early" };
  }
  const recent = history.slice(-window);
  const xs = recent.map((m) => m.step);
  const ys = recent.map((m) => m.counts[kind]);
  const last = recent[recent.length - 1]!;
  const countNow = last.counts[kind];
  const share = last.population > 0 ? countNow / last.population : 0;
  const [slope, resid] = linearSlopeAndResid(xs, ys);

  let direction: Trend["direction"];
  if (countNow === 0) direction = "extinct";
  else if (slope > 0.02) direction = "growing";
  else if (slope < -0.02) direction = "declining";
  else direction = "stable";

  const span = last.step - recent[0]!.step;
  let qualifier: Trend["qualifier"];
  if (history.length < MIN_STEPS_FOR_VERDICT || span < MIN_STEPS_FOR_VERDICT) {
    qualifier = "early";
  } else if (resid > 0 && resid >= Math.abs(slope) * Math.max(span, 1)) {
    qualifier = "noisy";
  } else {
    qualifier = "clear";
  }

  return { kind, count: countNow, share, slope, direction, qualifier };
}

export function rollingBirthsDeaths(
  history: readonly StepMetrics[],
  window = 200,
): Record<AgentKind, readonly [number, number]> {
  const recent = history.slice(-window);
  const out = {
    truth: [0, 0] as readonly [number, number],
    ui: [0, 0] as readonly [number, number],
    evolving_ui: [0, 0] as readonly [number, number],
  };
  for (const kind of AGENT_TYPES_ORDERED) {
    let b = 0;
    let d = 0;
    for (const m of recent) {
      b += m.birthsByKind[kind];
      d += m.deathsByKind[kind];
    }
    out[kind] = [b, d];
  }
  return out;
}

export function exclusionOnset(history: readonly StepMetrics[], kind: AgentKind): number | null {
  if (history.length === 0) return null;
  const last = history[history.length - 1]!;
  if (last.counts[kind] !== 0) return null;
  let onset = last.step;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]!.counts[kind] === 0) {
      onset = history[i]!.step;
    } else {
      break;
    }
  }
  return onset;
}

export type VerdictStatus =
  | "insufficient"
  | "control_precondition_absent"
  | "supports_fbt"
  | "contradicts"
  | "inconclusive";

export interface Verdict {
  readonly status: VerdictStatus;
  readonly headline: string;
  readonly detail: string;
}

function initialShareOf(rules: RulesSnapshot, kind: AgentKind): number {
  for (const [k, s] of rules.initialShares) {
    if (k === kind) return s;
  }
  return 0;
}

/**
 * Allocation-aware, evidence-based single-seed FBT verdict.
 * Compares truth's current share against its own neutral starting baseline,
 * keys off measurable bin impurity, and stays honest about single-seed limits.
 */
export function fbtVerdict(snap: SimulationSnapshot, history: readonly StepMetrics[]): Verdict {
  const rules = snap.rules;
  const total = snap.metrics.population;
  const steps = history.length;

  if (total === 0) {
    return {
      status: "insufficient",
      headline: "No population: nothing to conclude.",
      detail: "All agents are extinct; this run cannot speak to fitness-beats-truth.",
    };
  }
  if (steps < MIN_STEPS_FOR_VERDICT) {
    return {
      status: "insufficient",
      headline: `Too early to tell (${steps} steps).`,
      detail:
        "Population differences this early are within start-up variation. Let the run develop before reading a trend.",
    };
  }

  const truthShare = snap.metrics.counts.truth / total;
  const baseTruth = initialShareOf(rules, "truth");
  if (baseTruth <= 0 || baseTruth >= 1) {
    return {
      status: "insufficient",
      headline: "Single-side run: cannot evaluate fitness-beats-truth.",
      detail: `Initial truth baseline is ${Math.round(baseTruth * 100)}%. Evaluating fitness-beats-truth requires both truth and interface strategies in the starting population.`,
    };
  }

  const precond = fbtPreconditionPresent(rules);
  const caveat = "Single seed, one run. Use Statistical Lab for multi-seed validation.";
  const curPct = `${Math.round(truthShare * 100)}%`;
  const basePct = `${Math.round(baseTruth * 100)}%`;

  if (!precond) {
    if (truthShare >= 0.5 * baseTruth) {
      return {
        status: "control_precondition_absent",
        headline: "Control scenario: truth stays competitive as expected.",
        detail: `Every truth bin is payoff-pure here, so veridical perception can separate food from danger (FBT precondition absent). Truth holds ${curPct} vs a ${basePct} start. ${caveat}`,
      };
    }
    return {
      status: "contradicts",
      headline: "Truth declining despite a payoff-pure control partition.",
      detail: `Truth bins are pure yet truth is losing share (${curPct} vs ${basePct} start). With the FBT precondition absent, this points to perception cost or drift rather than aliasing. ${caveat}`,
    };
  }

  if (truthShare < 0.5 * baseTruth) {
    return {
      status: "supports_fbt",
      headline: "Consistent with fitness-beats-truth (this run).",
      detail: `Truth has fallen to ${curPct} from a ${basePct} start while its bins straddle payoff boundaries and cannot resolve food from danger. ${caveat}`,
    };
  }
  if (truthShare > 1.2 * baseTruth) {
    return {
      status: "contradicts",
      headline: "Truth is resisting exclusion this run.",
      detail: `Despite impure bins, truth holds ${curPct} (above its ${basePct} start), contrary to the FBT-predicted collapse. ${caveat}`,
    };
  }
  return {
    status: "inconclusive",
    headline: "Not yet conclusive.",
    detail: `Truth is near its ${basePct} starting share (${curPct}); the population difference is not yet decisive. ${caveat}`,
  };
}

export interface StrategyProfile {
  readonly kind: AgentKind;
  readonly name: string;
  readonly shortRole: string;
  readonly represents: string;
  readonly howItSees: string;
  readonly whyItWinsOrLoses: string;
}

/** Canonical human-readable guide explaining what each agent strategy represents in Hoffman's FBT test. */
export const STRATEGY_GUIDE: Readonly<Record<AgentKind, StrategyProfile>> = {
  truth: {
    kind: "truth",
    name: "Truth",
    shortRole: "Raw magnitude bins (veridical)",
    represents:
      "A veridical perceiver that measures objective world values (0 to 255) split into ordered magnitude bins, ignoring payoff boundaries.",
    howItSees:
      "Divides 0 to 255 into equal order-preserving bins (t0, t1, ...) and pays a metabolic perception cost every step.",
    whyItWinsOrLoses:
      "Competitive when good states form a monotone range (all bins pure), but collapses when disjoint good bands cut across bins and alias food with danger.",
  },
  ui: {
    kind: "ui",
    name: "Static UI",
    shortRole: "Pre-evolved payoff oracle",
    represents:
      "An already-evolved fitness interface (Hoffman's desktop icon): collapses reality directly into food vs danger with 100% accuracy from step 0.",
    howItSees:
      "Maps every cell inside true good bands to food and everything else to danger using only 2 pure categories at low or zero cost.",
    whyItWinsOrLoses:
      "Dominates 3-species non-monotone runs because it starts fully optimal at step 0, out-reproducing both aliased Truth and un-evolved Evolving UI before evolution has time to act.",
  },
  evolving_ui: {
    kind: "evolving_ui",
    name: "Evolving UI",
    shortRole: "Mutating band guesses (adaptive)",
    represents:
      "A naive interface that starts blind (2 random value bands, ~25% recall) and evolves its perceptual boundaries via mutation and selection.",
    howItSees:
      "Calls a cell food if its value falls inside any of its 1 to 4 heritable [lo, hi] bands, mutating band edges on reproduction.",
    whyItWinsOrLoses:
      "Usually crowded out early by the already-perfect Static UI oracle in 3-way runs, but discovers the food bands and beats Truth on its own in a fair 2-species contest (Regime D).",
  },
};

export interface WinnerExplanation {
  readonly leaderKind: AgentKind | null;
  readonly leaderLabel: string;
  readonly leaderSharePct: number;
  readonly summary: string;
  readonly reasons: readonly string[];
  readonly suggestedPresetId: string | null;
  readonly suggestedPresetLabel: string | null;
}

/**
 * Pure snapshot-only causal explanation of WHO is currently leading/winning and WHY.
 * Specifically distinguishes Static UI's pre-evolved oracle advantage from Evolving UI's
 * evolved adaptation and Truth's monotone competitiveness.
 */
export function winnerAttribution(
  snap: SimulationSnapshot,
  history: readonly StepMetrics[],
): WinnerExplanation {
  const total = snap.metrics.population;
  if (total === 0) {
    return {
      leaderKind: null,
      leaderLabel: "Extinct",
      leaderSharePct: 0,
      summary: "All strategies went extinct under the current environment and energy settings.",
      reasons: ["Population reached 0 before any strategy stabilized."],
      suggestedPresetId: "non_monotone_default",
      suggestedPresetLabel: "Reset to Default FBT",
    };
  }

  const rules = snap.rules;
  const counts = snap.metrics.counts;
  const purity = truthBinPurity(rules);
  const impureCount = purity.filter((b) => !b.isPure).length;
  const precond = impureCount > 0;
  const evoAlign = evolvingAlignment(snap);
  const stats = perKindStats(snap);
  const truthStats = stats.find((s) => s.kind === "truth")!;
  const uiStats = stats.find((s) => s.kind === "ui")!;
  const evoStats = stats.find((s) => s.kind === "evolving_ui")!;

  // Pick leader deterministically in canonical order (never on agentId)
  let leader: AgentKind = "truth";
  let leaderCount = -1;
  for (const k of AGENT_TYPES_ORDERED) {
    if (counts[k] > leaderCount) {
      leader = k;
      leaderCount = counts[k];
    }
  }

  const sharePct = (leaderCount / total) * 100;
  const presentKinds = AGENT_TYPES_ORDERED.filter((k) => counts[k] > 0);
  const isEarly = history.length < MIN_STEPS_FOR_VERDICT;

  // Check if tied at top
  const topCountMatches = AGENT_TYPES_ORDERED.filter((k) => counts[k] === leaderCount);
  if (isEarly && topCountMatches.length > 1) {
    return {
      leaderKind: null,
      leaderLabel: "Tied (early run)",
      leaderSharePct: sharePct,
      summary: `Step ${snap.step}: populations are still near starting parity while agents sample their first categories.`,
      reasons: [
        precond
          ? `${impureCount}/${purity.length} truth bins mix food and danger; watch Truth lose efficiency as learning settles.`
          : `All ${purity.length} truth bins are payoff-pure (monotone control); no aliasing handicap exists here.`,
        counts.ui > 0 && counts.evolving_ui > 0
          ? "Static UI starts with exact food/danger bands at step 0, whereas Evolving UI begins with random guesses."
          : "Let the simulation advance past 40 steps to separate selection signal from start-up noise.",
      ],
      suggestedPresetId: null,
      suggestedPresetLabel: null,
    };
  }

  if (leader === "ui") {
    const reasons: string[] = [
      `Pre-evolved oracle head start: Static UI maps food vs danger with 100% accuracy from step 0 using only 2 categories (paying ${rules.uiCost.toFixed(2)} energy/step).`,
    ];
    if (precond) {
      reasons.push(
        `Why Truth falls behind: ${impureCount}/${purity.length} truth bins straddle payoff boundaries (mixing food and danger), it spreads learning over ${rules.truthBins} bins, and pays ${rules.truthCost.toFixed(2)} energy/step.`,
      );
    } else {
      reasons.push(
        `Monotone control note: all ${purity.length} truth bins are pure here, so Static UI's edge is faster 2-category learning, lower perception cost (${rules.uiCost.toFixed(2)} vs ${rules.truthCost.toFixed(2)}), or random drift rather than aliasing.`,
      );
    }

    const hadEvo = initialShareOf(rules, "evolving_ui") > 0 || evoStats.count > 0;
    if (hadEvo) {
      const recallNote =
        evoAlign !== null
          ? `currently ${Math.round(evoAlign.recall * 100)}% recall / ${Math.round(evoAlign.precision * 100)}% precision`
          : "already crowded out before adapting";
      reasons.push(
        `Why Evolving UI loses to Static UI: Evolving UI starts with random band guesses (${recallNote}), so the already-perfect Static UI fills carrying capacity before mutation can tune Evolving UI.`,
      );
    }

    return {
      leaderKind: "ui",
      leaderLabel: "Static UI",
      leaderSharePct: sharePct,
      summary:
        presentKinds.length === 1
          ? `Static UI achieved full dominance (100% of ${total} agents) by combining exact 2-category payoff perception with zero warm-up delay.`
          : `Static UI leads at ${Math.round(sharePct)}% (${uiStats.count}/${total} agents) because it starts as an already-optimal fitness interface at step 0.`,
      reasons,
      suggestedPresetId: hadEvo ? "two_species_evolution" : "monotone_control",
      suggestedPresetLabel: hadEvo
        ? "Remove Oracle: Run 2-Species Evolution"
        : "Test Monotone Control",
    };
  }

  if (leader === "evolving_ui") {
    const reasons: string[] = [];
    if (evoAlign !== null) {
      reasons.push(
        `Evolved perceptual fit: selection tuned Evolving UI's heritable bands to ${Math.round(evoAlign.recall * 100)}% recall and ${Math.round(evoAlign.precision * 100)}% precision without any hardcoded oracle.`,
      );
    }
    if (precond) {
      reasons.push(
        `Why Truth falls behind: ${impureCount}/${purity.length} truth bins alias food with danger while paying ${rules.truthCost.toFixed(2)}/step (mean energy ${truthStats.count > 0 ? truthStats.meanEnergy.toFixed(0) : "0"} vs ${evoStats.meanEnergy.toFixed(0)} for Evolving UI).`,
      );
    } else {
      reasons.push(
        `Truth bins are payoff-pure here; Evolving UI's lead reflects lower perception cost (${rules.uiCost.toFixed(2)} vs ${rules.truthCost.toFixed(2)}) and compact 2-category learning.`,
      );
    }
    return {
      leaderKind: "evolving_ui",
      leaderLabel: "Evolving UI",
      leaderSharePct: sharePct,
      summary:
        presentKinds.length === 1
          ? `Evolving UI excluded competitors (100% of ${total} agents) by evolving fitness-aligned bands from random guesses.`
          : `Evolving UI leads at ${Math.round(sharePct)}% (${evoStats.count}/${total} agents) through heritable band adaptation.`,
      reasons,
      suggestedPresetId: precond ? "monotone_control" : null,
      suggestedPresetLabel: precond ? "Compare Against Monotone Control" : null,
    };
  }

  // Leader === "truth"
  const reasons: string[] = [];
  if (!precond) {
    reasons.push(
      `No aliasing handicap: every one of Truth's ${purity.length} bins is 100% payoff-pure here, so veridical perception resolves food from danger cleanly.`,
    );
  } else {
    reasons.push(
      `Resisting aliasing so far: despite ${impureCount}/${purity.length} mixed bins, Truth holds ${Math.round(sharePct)}% (${truthStats.count}/${total} agents, mean energy ${truthStats.meanEnergy.toFixed(0)}).`,
    );
  }
  if (counts.ui === 0 && evoAlign !== null && evoAlign.recall < 0.5) {
    reasons.push(
      `Evolving UI has not yet discovered the good bands (recall ${Math.round(evoAlign.recall * 100)}%), giving Truth a temporary early edge until evolution catches up.`,
    );
  }
  return {
    leaderKind: "truth",
    leaderLabel: "Truth",
    leaderSharePct: sharePct,
    summary: !precond
      ? `Truth leads at ${Math.round(sharePct)}% (${truthStats.count}/${total} agents) in a payoff-pure control world where truth can track fitness.`
      : `Truth currently leads at ${Math.round(sharePct)}% (${truthStats.count}/${total} agents) on this seed.`,
    reasons,
    suggestedPresetId: !precond ? "non_monotone_default" : null,
    suggestedPresetLabel: !precond ? "Compare Against Non-Monotone FBT" : null,
  };
}

export function whyLines(snap: SimulationSnapshot, history: readonly StepMetrics[]): string[] {
  const rules = snap.rules;
  const verdict = fbtVerdict(snap, history);
  const lines = ["WHY THIS IS HAPPENING", verdict.headline, ""];

  for (const kind of AGENT_TYPES_ORDERED) {
    const tr = populationTrend(history, kind);
    lines.push(
      `  ${kind.padEnd(11)} ${String(tr.count).padStart(3)}  ${`${Math.round(tr.share * 100)}%`.padStart(4)}  ${tr.direction} (${tr.qualifier})`,
    );
  }
  lines.push("");

  const purity = truthBinPurity(rules);
  const impure = purity.filter((b) => !b.isPure);
  const truth = kindStatsOf(snap, "truth");
  const ui = kindStatsOf(snap, "ui");
  const evoStats = kindStatsOf(snap, "evolving_ui");

  lines.push("DRIVERS (measured):");
  if (impure.length > 0) {
    const worst = impure
      .slice(0, 4)
      .map((b) => `${b.label}=${Math.round(b.goodFrac * 100)}% food`)
      .join(", ");
    lines.push(
      `  aliasing: ${impure.length}/${purity.length} truth bins straddle payoff (${worst})`,
    );
  } else {
    lines.push("  aliasing: none (every truth bin is payoff-pure control)");
  }

  lines.push(
    `  cost: truth pays ${rules.truthCost.toFixed(2)}/step vs ${rules.uiCost.toFixed(2)} for interface (lifetime ~${Math.round(truth.meanLifetimeCost)} energy/agent)`,
  );

  const truthCats = truth.count > 0 ? `~${Math.round(truth.medianCategories)}` : "n/a";
  const ifaceCats =
    ui.count > 0
      ? `~${Math.round(ui.medianCategories)} for UI`
      : evoStats.count > 0
        ? `~${Math.round(evoStats.medianCategories)} for evolving UI`
        : "n/a for interface";
  lines.push(`  learning: truth spreads samples over ${truthCats} categories vs ${ifaceCats}`);

  const evo = evolvingAlignment(snap);
  if (evo !== null) {
    lines.push(
      `  evolving-UI bands vs true payoff: recall ${Math.round(evo.recall * 100)}%, precision ${Math.round(evo.precision * 100)}%`,
    );
  }
  lines.push("", verdict.detail);
  return lines;
}

export function inspectorLines(snap: SimulationSnapshot, agent: AgentSnapshot): string[] {
  const rules = snap.rules;
  const cx = agent.x;
  const cy = agent.y;
  const w = snap.environment.trueStates[cx * snap.environment.gridSize + cy]!;
  const good = isGoodCell(snap.environment, cx, cy);
  const est = agent.learnedEstimate;

  const lines = [
    `id ${agent.agentId}  kind ${agent.kind}`,
    `age ${agent.age}  offspring ${agent.totalOffspring}`,
    `energy ${agent.energy.toFixed(1)}  gain(life) ${agent.cumulativeGain.toFixed(1)}`,
    `NOW at (${cx}, ${cy}): state ${w}, payoff ${good ? "food (+)" : "danger (-)"}, perceives ${agent.perceivedCategory}, learned E ${est === null ? "n/a" : `${est >= 0 ? "+" : ""}${est.toFixed(2)}`} (n=${agent.learnedCount})`,
  ];

  if (agent.perceivedCategory.startsWith("t")) {
    const bin = truthBinPurity(rules).find((b) => b.label === agent.perceivedCategory);
    if (bin && !bin.isPure) {
      lines.push(`AMBIGUOUS BIN: ${bin.label} is ${Math.round(bin.goodFrac * 100)}% food`);
    }
  }

  if (agent.decisionCategory === null) {
    lines.push("LAST STEP: newborn (has not acted yet)");
  } else {
    const de = agent.decisionEstimate;
    lines.push(
      `LAST STEP: saw ${agent.decisionCategory} (E ${de === null ? "n/a" : `${de >= 0 ? "+" : ""}${de.toFixed(2)}`}) -> ${agent.lastAction ?? "n/a"}`,
    );
    if (agent.lastEnergyChange !== null) {
      lines.push(
        `net delta ${agent.lastEnergyChange >= 0 ? "+" : ""}${agent.lastEnergyChange.toFixed(2)}`,
      );
    }
  }

  if (agent.bands !== null) {
    const ov = bandOverlap(agent.bands, rules.goodBands);
    lines.push(
      `bands ${JSON.stringify(agent.bands)} | recall ${Math.round(ov.recall * 100)}%, precision ${Math.round(ov.precision * 100)}%`,
    );
  }
  return lines;
}

import { DEFAULT_CONFIG, cloneConfig } from "./config";
import type { SimulationConfig } from "./types";

export interface RegimePreset {
  readonly id: string;
  readonly shortLabel: string;
  readonly title: string;
  readonly hypothesis: string;
  readonly expectedBehavior: string;
  readonly buildConfig: (seed?: number) => SimulationConfig;
}

export const REGIME_PRESETS: readonly RegimePreset[] = [
  {
    id: "non_monotone_default",
    shortLabel: "Default FBT",
    title: "A. Non-Monotone Default (Aliasing + Cost)",
    hypothesis:
      "Disjoint good bands [[48, 80], [176, 208]] straddle the 8 truth-bin boundaries while veridical perception pays 0.5 energy/step.",
    expectedBehavior:
      "Truth bins alias food and danger together; interface perception drives truth toward extinction.",
    buildConfig: (seed = 42) => {
      const cfg = cloneConfig(DEFAULT_CONFIG);
      cfg.seed = seed;
      return cfg;
    },
  },
  {
    id: "zero_cost_aliasing",
    shortLabel: "Zero-Cost Aliasing",
    title: "B. Zero-Cost Aliasing Control",
    hypothesis:
      "Remove metabolic cost completely (truth_cost = 0, ui_cost = 0) while keeping non-monotone bands to isolate perceptual aliasing from cost.",
    expectedBehavior:
      "Truth still collapses despite free perception, proving non-monotone aliasing drives exclusion.",
    buildConfig: (seed = 42) => {
      const cfg = cloneConfig(DEFAULT_CONFIG);
      cfg.seed = seed;
      cfg.perception.truth_cost = 0.0;
      cfg.perception.ui_cost = 0.0;
      return cfg;
    },
  },
  {
    id: "monotone_control",
    shortLabel: "Monotone Control",
    title: "C. Monotone Negative Control",
    hypothesis:
      "Align payoff to a single monotone top band [[128, 255]] with zero cost so every truth bin is 100% payoff-pure.",
    expectedBehavior:
      "FBT precondition is absent; truth stays competitive near or above its neutral starting share.",
    buildConfig: (seed = 42) => {
      const cfg = cloneConfig(DEFAULT_CONFIG);
      cfg.seed = seed;
      cfg.payoff.good_bands = [[128, 255]];
      cfg.perception.truth_cost = 0.0;
      cfg.perception.ui_cost = 0.0;
      return cfg;
    },
  },
  {
    id: "two_species_evolution",
    shortLabel: "2-Species Evolution",
    title: "D. Evolving Interface vs Truth (No Oracle)",
    hypothesis:
      "Remove the static UI oracle and lock kind-mutation to initial kinds so EvolvingUIAgent must discover good bands purely through selection.",
    expectedBehavior:
      "Over 3,000 to 6,000 steps, evolving-UI band recall climbs from ~25% toward ~70% and overtakes truth.",
    buildConfig: (seed = 42) => {
      const cfg = cloneConfig(DEFAULT_CONFIG);
      cfg.seed = seed;
      cfg.num_steps = 6000;
      cfg.initial_agent_types = ["truth", "evolving_ui"];
      cfg.mutation_respects_initial_types = true;
      cfg.mutation_rate = 0.05;
      return cfg;
    },
  },
  {
    id: "seasonal_drift",
    shortLabel: "Seasonal Drift",
    title: "E. Seasonal Non-Stationary Payoff",
    hypothesis:
      "Oscillate the good bands sinusoidally (+/- 24 over period 600) so static bins and evolving interfaces face a moving target.",
    expectedBehavior:
      "Dynamic band shifts continuously re-mix truth bins and test adaptive tracking speed.",
    buildConfig: (seed = 42) => {
      const cfg = cloneConfig(DEFAULT_CONFIG);
      cfg.seed = seed;
      cfg.payoff.seasonal_drift_period = 600;
      cfg.payoff.seasonal_drift_amplitude = 24;
      return cfg;
    },
  },
];

export function getPresetById(id: string): RegimePreset {
  return REGIME_PRESETS.find((p) => p.id === id) ?? REGIME_PRESETS[0]!;
}

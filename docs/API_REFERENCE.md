# Hoffman FBT Lab code reference

The browser app imports these TypeScript modules directly. The paths below are relative to the repository root. See the [runbook](../RUNBOOK.md) to work through the same experiments in the browser.

## Configuration

[validateConfig](../src/engine/config.ts) checks an object and returns a `SimulationConfig`. The four required fields are `grid_size`, `num_agents`, `num_steps` and `max_agents`. A minimal settings file looks like this.

```json
{
  "grid_size": 20,
  "num_agents": 60,
  "num_steps": 1000,
  "max_agents": 120,
  "seed": 42
}
```

### Population and behaviour

| Field | Default in the app | Meaning and limits |
| --- | --- | --- |
| `grid_size` | 20 | Positive integer side length of the square grid |
| `num_agents` | 60 | Positive integer starting population, at most `max_agents` |
| `max_agents` | 120 | Positive integer carrying capacity |
| `num_steps` | 20000 | Positive integer run length |
| `seed` | 42 | Integer or `null`. A missing seed validates as `null`. The CPU engine uses 12345 for a null seed and accepts 0. |
| `initial_agent_types` | `["truth", "ui", "evolving_ui"]` | Nonempty list of known kinds, cycled during initialization |
| `mutation_respects_initial_types` | `false` | When true, mutation can only introduce kinds from the initial list |
| `energy_loss_move` | 1 | Nonnegative cost of moving or exploring |
| `reproduction_energy_threshold` | 150 | Positive energy threshold for reproduction |
| `reproduction_energy_cost` | 50 | Positive cost of producing offspring |
| `mutation_rate` | 0.05 | Probability from 0 to 1 |
| `exploration_rate` | 0.1 | Probability from 0 to 1 |
| `decision_epsilon` | 0.5 | Nonnegative threshold around zero where agents explore |

### Payoff and perception

The dotted paths below refer to fields inside the `payoff` and `perception` objects.

| Field | Default | Meaning and limits |
| --- | --- | --- |
| `payoff.good_bands` | `[[48,80],[176,208]]` | At least one inclusive integer interval with 0 ≤ low ≤ high ≤ 255 |
| `payoff.energy_gain_food` | 10 | Positive base gain inside a band |
| `payoff.energy_loss_danger` | 8 | Nonnegative magnitude of the loss outside the bands |
| `payoff.noise` | 0.5 | Nonnegative half-width of uniform noise on the realized payoff |
| `payoff.seasonal_drift_period` | `null` | A positive period enables movement of the bands. Zero or `null` disables it. |
| `payoff.seasonal_drift_amplitude` | `null` | Nonnegative amplitude. A null value gives amplitude 20 when drift is enabled. |
| `perception.truth_bins` | 8 | Integer from 2 to 64 |
| `perception.truth_cost` | 0.5 | Nonnegative per-step cost for Truth |
| `perception.ui_cost` | 0 | Nonnegative per-step cost for both interface kinds |

### Environment

| Field | Default | Meaning and limits |
| --- | --- | --- |
| `environment_update_frequency` | 500 | Positive integer number of steps between major shifts |
| `environment_volatility` | 0.5 | Nonnegative scale for shifts and drift |
| `catastrophe_frequency` | 0.2 | Probability from 0 to 1 used for catastrophic changes |

## Step through the model

This example uses the project’s TypeScript import alias. It can run inside a Vitest test.

```ts
import { getPresetById } from "@/engine/presets";
import { HoffmanSimulation } from "@/engine/simulation";
import { buildSnapshot } from "@/engine/snapshot";
import { truthBinPurity } from "@/analysis/explanation";

const config = getPresetById("monotone_control").buildConfig(42);
const sim = new HoffmanSimulation(config);
const stats = sim.runOneStep(0);
const frame = buildSnapshot(sim, stats);
const bins = truthBinPurity(frame.rules);
```

- [Presets](../src/engine/presets.ts) build a fresh configuration. An unknown ID falls back to the first preset.
- [HoffmanSimulation](../src/engine/simulation.ts) accepts a configuration object. For a full run, start a new instance and call `run(steps)`. It returns counts, extinction, evolving recall and elapsed time. It stops early if the population dies out.
- [Payoff](../src/engine/payoff.ts) provides `getGoodBands`, `worldPayoff` and `truthBinIndex`. The bin index is the integer part of `value × bins / 256`.
- [Snapshots](../src/engine/snapshot.ts) expose the environment, agents, metrics and current rules. Use `agentsAt` to find agents sharing a cell. [Explanations](../src/analysis/explanation.ts) include bin purity, band overlap, population trends and winner attribution.
- [stateFingerprint](../src/engine/fingerprint.ts) and `sim.rng.stateHex()` let tests compare the engine and random stream before and after an observation.

## Run and interpret a batch

[runBatchSimulations](../src/compute/webgpu/webgpuEngine.ts) accepts a [BatchRunRequest](../src/compute/types.ts) with `config` and an array of `seeds`. Optional fields include `steps`, `backend` (`auto`, `workers` or `webgpu`), `signal` and `onProgress`. Read `engine` from the result to identify the backend used.

[analyzeMultiRunResults](../src/analysis/statistics.ts) combines the configuration and per-run results. Inspect `population_dominance`, `truth_vs_baseline` and `hoffman_verdict` together. The [architecture notes](ARCHITECTURE.md#interpreting-a-result) explain the two comparisons. [Numerical functions](../src/analysis/statsMath.ts) implement the distributions and test calculations.

[Scenarios](../src/analysis/scenarios.ts) define parameter sweeps, derive seeds and aggregate results. [Exporters](../src/features/export/exporters.ts) build statistical JSON, CSV and Markdown downloads, plus scenario CSV and JSON. Statistical JSON contains `config`, `analysis` and `per_run`. Nonfinite numeric values serialize as `null`.

For the live worker’s request and response types, see [protocol.ts](../src/workers/protocol.ts).

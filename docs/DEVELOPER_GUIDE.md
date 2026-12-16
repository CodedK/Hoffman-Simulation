# Contributing to Hoffman FBT Lab

For setup and browser tests, start with the [runbook](../RUNBOOK.md). The [architecture](ARCHITECTURE.md) explains how the live and batch paths share the model.

## Where to start

| Change | Implementation | First check |
| --- | --- | --- |
| New experiment | [Presets](../src/engine/presets.ts) and [scenarios](../src/analysis/scenarios.ts) | [Regime tests](../tests/engine/fbt-regimes.test.ts) |
| Agent behaviour or payoff | [Simulation](../src/engine/simulation.ts), [payoff](../src/engine/payoff.ts) and [GPU shaders](../src/compute/webgpu/shaders.ts) | [Configuration and payoff](../tests/engine/config-payoff.test.ts) |
| A number in the inspector | [Snapshots](../src/engine/snapshot.ts) and [explanations](../src/analysis/explanation.ts) | [Explanation fixtures](../tests/analysis/explanation-oracle.test.ts) |
| Statistics | [Analysis](../src/analysis/statistics.ts) and [numerical functions](../src/analysis/statsMath.ts) | [Statistical fixtures](../tests/analysis/stats-oracle.test.ts) |
| Navigation or controls | [Workspaces](../src/features/) and [store](../src/store/labStore.ts) | [Browser tests](../tests/e2e/lab.spec.ts) |

## Keep comparisons meaningful

- Start a preset with `cloneConfig(DEFAULT_CONFIG)`. Mutating a shared band array can change the next experiment. A preset needs a stable ID because views use that ID to reconstruct the run.
- Keep the decision rule common to the three strategies. When you change a perceptual map, test values on both sides of each band boundary. Explain any change in cost or access to the payoff table.
- Draw random values through the simulation’s seeded generator. The inspector, renderer and exports must leave both the engine state and random stream unchanged. See [observer tests](../tests/engine/observer-purity.test.ts).
- When changing a CPU rule, check the equivalent GPU path. Compare population statistics over the same seed range. The generators differ, so equal seeds need not yield identical histories.
- When changing a verdict, cover the neutral starting share and extinction. A larger pooled population can reflect how many agents each strategy started with.

## Before opening a pull request

```sh
npm run check
npm run test:e2e
```

For fast feedback during development, `npm run test:invariants` runs the core model and analysis checks. To run those tests only when relevant files changed, pass the paths explicitly.

```sh
npm run check:changes -- src/engine/payoff.ts src/analysis/statistics.ts
```

With no paths, the command runs the invariant suite. It works independently of the editor. The full check also runs tests outside that suite.

Describe what changed and how to reproduce it. For a numerical change, include the configuration, seeds, step count, backend and an example before and after the change. For a visual change, show a desktop and a narrow layout. Include the browser and device when reporting a GPU issue.

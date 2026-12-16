# How the simulation runs

The live view follows one population over time. Statistical Lab, the sweeps and the four controls run many populations and keep summaries. Both paths start with the same [configuration](API_REFERENCE.md#configuration).

```mermaid
flowchart LR
  Inputs[Configuration and seed] --> Live[Live simulation worker]
  Live --> Snapshots[Grid and agent snapshots]
  Snapshots --> UI[Live Lab and inspector]
  Inputs --> Batch[Batch runner]
  Batch --> Pool[Worker pool]
  Batch --> GPU[WebGPU]
  Pool --> Results[Per-run results]
  GPU --> Results
  Results --> Stats[Statistics and exports]
```

## One step

[HoffmanSimulation](../src/engine/simulation.ts) stores positions, energy, kinds, inherited bands and learning records in separate typed arrays. An agent’s current array index identifies a slot. Selection and reproduction can change which agent occupies that slot on the next step.

The world wraps at its boundaries. Each cell has an integer state from 0 to 255. The [payoff functions](../src/engine/payoff.ts) turn the current food bands into lookup tables. For a given cell, Truth observes a bin number, Static UI reads the food classification and Evolving UI checks its own inherited intervals.

Each agent pays its perception cost and updates the running mean payoff for the observed category. The shared rule chooses whether to stay, move or explore. Learning uses the base payoff. Staying applies the realized payoff, including any configured noise. Movement costs energy. Agents with enough energy can reproduce. When the population exceeds capacity, selection combines fitness ranking with random retention.

## Watching a run

The [simulation worker](../src/workers/sim.worker.ts) owns the live engine. The UI requests steps and snapshots through a [typed protocol](../src/workers/protocol.ts). Requests carry a run ID so the UI can discard a late result after a restart.

[Snapshot construction](../src/engine/snapshot.ts) copies the grid. Transferring that copy to the UI leaves the worker’s grid available for the next step. The inspector reads snapshots, and [explanations](../src/analysis/explanation.ts) derive statistics from them. Opening a view must not advance the simulation or consume a random draw.

## Running batches

[runBatchSimulations](../src/compute/webgpu/webgpuEngine.ts) accepts a configuration and explicit seeds. Automatic mode tries WebGPU for at least eight seeds when an adapter is available. If GPU execution fails, the runner can fall back to workers. Cancelling a run propagates the cancellation.

The [worker pool](../src/compute/workerPool.ts) runs the CPU engine. In a process without Web Workers it uses a synchronous path. The GPU path uses [WGSL kernels](../src/compute/webgpu/shaders.ts) and its own random generator. Record the engine returned by the completed batch when comparing results.

## Interpreting a result

[The analysis](../src/analysis/statistics.ts) pairs Truth and combined interface counts within each seed. It also compares the final Truth share against the fraction of Truth entries in the starting list. Runs with no survivors contribute to extinction statistics but have no defined final share.

The directional verdict requires a significant count difference, an absolute standardized effect greater than 0.2 and a significant change in share in the same direction. If either side is absent from the initial configuration or fewer than two runs have survivors, the share comparison cannot establish a direction. The default significance level is 0.05.

For example, the default pool contains two interface kinds and one Truth kind. A final split of 40 interface agents to 20 Truth agents preserves the starting share. The count gap alone gives no evidence that Truth lost ground.

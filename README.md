# Hoffman FBT Lab

In the default world, staying on a cell with a value of 47 costs energy. Staying on a cell with a value of 48 earns it. An agent that sees the world in eight equal intervals puts both cells in the same category. How much does that distinction matter as the population evolves?

Hoffman FBT Lab is a browser simulation inspired by Donald Hoffman and colleagues’ work on perception and fitness. Three kinds of agents share a grid, compete for food and use the same rule to decide whether to stay or move. You can change what they perceive, what perception costs and how often the world changes.

![Live Lab showing the grid, agents, population history and species guide](docs/images/live_lab_agents.png)

## Run locally

Use Node.js 22.12 or newer and npm. From the repository root, run

```sh
npm ci
npm run dev
```

Open the address Vite prints. The simulation runs locally in the browser. WebGPU is optional. The [runbook](RUNBOOK.md) covers testing, exporting runs and static hosting.

## What the agents see

| Strategy | Information available to the agent |
| --- | --- |
| Truth | The interval containing the cell’s value on a scale from 0 to 255. The default uses eight intervals of width 32. |
| Static UI | Whether the cell falls inside a rewarding band. This strategy has direct access to the payoff categories. |
| Evolving UI | Whether the cell falls inside the agent’s own inherited bands. Offspring can inherit different boundaries. |

Here **UI** means a perceptual interface. Each strategy learns from the categories it can distinguish. The name **Truth** refers to an ordered measurement with limited resolution.

## Try changing one thing

1. Open **4 Controls**. On the default card, choose **Open Live** and press **5** for the split view. Drag the divider to compare the same cells through different lenses.
2. Four of the eight default bins contain both food and danger. Switch to **Zero-Cost Aliasing** to remove the extra energy charge paid by Truth. The classification problem remains.
3. Open the **Monotone** control. Its single rewarding interval starts at 128, exactly on a bin boundary. The display should now read **0/8 mixed**. Compare this with the zero-cost run to keep perception costs fixed.

![Split view of the same world through two perceptual maps](docs/images/live_lab_split_lens.png)

## Compare several seeds

The default population starts with 20 agents of each kind. Pooling both interface kinds gives 40 agents against 20 Truth agents before the first move. For that reason, a useful comparison is how far Truth’s share moves from its starting proportion.

Here is one reproducible example using the CPU implementation, eight seeds from 100 through 107 and the preset settings below. The last column is the mean of the final Truth shares. All eight runs in each row had survivors.

| Experiment | Steps per seed | Starting share | Mean final share |
| --- | ---: | ---: | ---: |
| A. Two food bands, Truth pays 0.5 energy per step | 1,000 | 33.33% | 0.42% |
| B. Same bands, no perception cost | 1,000 | 33.33% | 0.21% |
| C. Food from 128 to 255, no perception cost | 1,000 | 33.33% | 49.17% |
| D. Truth and Evolving UI only | 3,000 | 50.00% | 29.17% |

The result in D varies considerably across seeds. The one-sided test against 50% gave `p = 0.094`, above the lab’s 0.05 threshold. Eight runs leave the direction uncertain. [Repeat the comparison](RUNBOOK.md#repeat-the-four-experiments) with more seeds or change the width of the intervals in **Sweeps & Pareto**.

These experiments describe the rules implemented here. They cannot establish a general theorem about perception or draw conclusions about human vision.

## Look at individual runs

Open **Statistical** to see how much the result changes from seed to seed. In **Sweeps & Pareto**, vary the number of bins from 2 to 64 and open a result in Live Lab to inspect the boundaries. At 16 bins, each bin spans 16 values, so 47 and 48 finally land in different bins.

| Statistical Lab, 12 seeds and 600 steps | Perceptual capacity, 4 runs per setting |
| --- | --- |
| ![Individual seed results and the mean share for Truth](docs/images/statistical_lab.png) | ![Comparison across six settings from 2 to 64 bins](docs/images/capacity_pareto_lab.png) |

## Further reading

- [Model and worker architecture](docs/ARCHITECTURE.md) · [Code reference](docs/API_REFERENCE.md)
- [Contributor guide](docs/DEVELOPER_GUIDE.md) · [Performance measurements](docs/PERFORMANCE_GUIDE.md) · [Release history](history.md)
- Mark, Marion and Hoffman (2010), [Natural selection and veridical perceptions](https://doi.org/10.1016/j.jtbi.2010.07.020).
- Hoffman, Singh and Prakash (2015), [The interface theory of perception](https://doi.org/10.3758/s13423-015-0890-8).
- Prakash and colleagues (2021), [Fitness beats truth in the evolution of perception](https://doi.org/10.1007/s10441-020-09400-0).

## Citation and license

If you use the simulation or its results in published work, please cite the software and the research you draw on. [CITATION.cff](CITATION.cff) contains the software citation.

> Kalatzantonakis, P. (2026). *Hoffman FBT Lab* (Version 2.0.0) [Computer software]. [GitHub](https://github.com/CodedK/Hoffman-Simulation).

The current source is available under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Earlier distributions of the software retain their original MIT license.

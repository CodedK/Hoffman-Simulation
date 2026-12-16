# Measuring performance

## Simulation throughput

Run `npm run benchmark` in the repository root. The [benchmark](../scripts/benchmark.ts) sets seed 42, creates a fresh engine for each row and measures the time spent advancing the simulation. It excludes rendering, browser startup and worker communication.

A run on 16 December 2026 used Node.js 24.18.0 on Windows and an Intel Core Ultra 9 285K.

| Grid | Starting population | Capacity | Steps | Elapsed | Steps per second |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20 × 20 | 60 | 120 | 5,000 | 153.0 ms | 32,681 |
| 35 × 35 | 150 | 300 | 2,000 | 124.6 ms | 16,057 |
| 50 × 50 | 300 | 500 | 1,000 | 107.0 ms | 9,342 |

The workloads run for different numbers of steps. Compare throughput within a row across revisions. Repeat the command several times on the same machine before drawing conclusions from a small change.

## Browser batches

Use the [four-experiment procedure](../RUNBOOK.md#repeat-the-four-experiments). Fix the configuration, starting seed, number of runs and steps. Record the browser, hardware, reported engine and elapsed time. Measure CPU and GPU separately. Automatic mode can choose a different backend as the batch size changes.

A higher batch throughput does not predict the frame rate of Live Lab. To investigate a slow display, profile the canvas and inspector while replaying the same configuration at the same speed.

## Download size

```sh
npm run build
npm run check:bundle
```

The [size check](../scripts/check-bundle.mjs) gzips JavaScript and CSS at level 9 and sums assets referenced directly from the root build’s `index.html`. The measured initial set was **156.5 KiB** against a **180 KiB** limit. All JS and CSS chunks together measured **215.0 KiB**. These numbers exclude fonts and HTTP overhead.

Run the check on a default build. Its matcher reads `/assets/` URLs and can miss files in a build made with a custom `--base`. For a subpath build, verify requests in the browser as described in the [runbook](../RUNBOOK.md#static-hosting).

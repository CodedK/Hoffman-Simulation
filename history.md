# Release history

## Current source

The live view includes a species guide and a breakdown of the factors associated with population changes. The repository includes citation metadata and an Apache 2.0 license for the current source. The public repository starts with this browser version. Earlier distributions retain their original MIT license.

## 2.0.0 · 14 December 2026

The simulation moved from Python to TypeScript. The browser runs the interactive world in a worker and can distribute batches across workers or WebGPU. The release includes the split view, statistical comparisons, parameter sweeps and four control experiments.

When comparing older results, record the implementation and backend. Matching seeds across Python, browser workers and WebGPU do not guarantee the same random sequence.

## 1.2.0 · 14 December 2026

The last Python release added GPU execution for statistical batches and parameter sweeps.

## 1.1.0 · 12 December 2026

This release updated the statistical tests, selection logic, configuration checks and visualizer. It predates the browser interface.

For instructions on running the browser version and reproducing its experiments, see [the runbook](RUNBOOK.md).

# Running Hoffman FBT Lab

## Start a session

Use Node.js 22.12 or newer and npm. In the repository root, install from the lockfile and start the development server.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Visit [127.0.0.1:5173](http://127.0.0.1:5173/). Press **N** in Live Lab to advance one step. Select a cell to inspect the agents there. Stop the server with Ctrl+C.

### Live Lab shortcuts

Move focus out of any input before using the keyboard.

| Key | Action |
| --- | --- |
| Space, N, R | Play or pause, step once, restart |
| `[` and `]`, T | Adjust the step rate or toggle Turbo |
| 1, 2, 3 | Show cell values, payoffs or agents |
| 4, 5 | Show a perception map or the split view |
| C | Cycle through agents on the selected cell |
| + and − | Zoom in and out |
| S, ? | Save a PNG or open shortcut help |

## Repeat the four experiments

For a quick comparison, open **4 Controls**, set **Seeds** to 8 and choose **Run All 4 Regimes**. Each preset starts at seed 100. A, B and C run for 1,000 steps. D runs for 3,000. The separate D preset in Live Lab defaults to 6,000 steps.

To reproduce the [README table](README.md#compare-several-seeds) on the CPU, use **Statistical**. For each of the four presets, select **Worker Pool** under **Compute Engine**, enter `100` for **Seed**, `8` for **Seeds (Runs)** and the step count above for **Steps / Run**. Press **Run** and export the results before starting the next batch.

- A uses the two default food bands and charges Truth 0.5 energy per step.
- B sets both perception costs to zero. Compare A and B to isolate the extra charge.
- C keeps both costs at zero and changes the food band to `[128, 255]`. Compare B and C to see what happens when the payoff boundary aligns with the bins.
- D starts with Truth and Evolving UI. Kind mutations stay within those two strategies. Its starting Truth share is one half.

Each batch uses consecutive seeds. Record the first seed, run count, steps, preset, actual compute engine and code revision. Automatic mode can choose WebGPU for batches of eight or more. Its random stream differs from the CPU stream, so use the same engine for a seed-by-seed comparison.

## Save and restore

In **Simulation Parameters**, choose **Export JSON** to save the settings. Use **Import JSON**, inspect the values and choose **Apply and Restart** to start a new run. This file saves the configuration. Resuming a population partway through a run would also require its evolving state.

Statistical Lab exports JSON, CSV and Markdown. Use JSON for the settings and individual outcomes, CSV for plotting and Markdown for a summary. Keep the batch seed separately, especially when using the active configuration. Its stored seed can differ from the seed entered for the batch. See the [configuration reference](docs/API_REFERENCE.md#configuration).

## Test and build

```sh
npm run check
npx playwright install chromium
npm run test:e2e
```

`npm run check` runs TypeScript, Biome, unit tests, the production build and the initial bundle size check. Install Chromium once for the locked Playwright version. The browser tests serve the existing build on `127.0.0.1:4179`. Keep that port free. The suite uses desktop and mobile viewports and checks selected pages with axe. Keyboard use, screen readers and other browsers still need manual review.

For a short manual check, run `npm run preview -- --host 127.0.0.1` and open [the preview](http://127.0.0.1:4173/).

1. Step once in Live Lab and drag the split-view divider.
2. Run six seeds for 300 steps in Statistical. Check that results appear.
3. Open **4 Controls**, then open the monotone preset in Live Lab. Check for **0/8 mixed**.

### Refresh the screenshots

In one terminal, run the following after a build.

```sh
npx vite preview --host 127.0.0.1 --port 4179 --strictPort
```

In a second terminal run `node scripts/capture-docs-screenshots.mjs`. This overwrites files in `docs/images/`. Set `PREVIEW_URL` to point at a different local preview. Stop the preview before running the browser suite.

## Static hosting

The default build expects the site root. For a path such as `/Hoffman-Simulation/`, build with that exact base, including the final slash.

```sh
npm run build -- --base=/Hoffman-Simulation/
npm run preview -- --host 127.0.0.1 --base=/Hoffman-Simulation/
```

Open [the subpath preview](http://127.0.0.1:4173/Hoffman-Simulation/). Check both the grid and a statistical run. Host the entire `dist/` directory over HTTPS. Preserve the last working build and its commit ID. For rollback, restore that directory together with its matching assets, then repeat the manual checks.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| Blank page after deployment | Check the base path and look for missing JS or CSS in the network panel. Rebuild for the actual directory. |
| Browser tests fail to start | Check that the production build exists, Chromium is installed and port 4179 is free. Inspect traces in `test-results/`. |
| WebGPU unavailable or a batch ran on workers | Use HTTPS or loopback and check browser support. Select **Worker Pool** to repeat the run on the CPU. |
| Results differ between runs | Compare the preset, seed range, step count and actual backend. Check the count of runs with surviving agents. |
| Configuration rejected | Check the [required keys and bounds](docs/API_REFERENCE.md#configuration) and choose the settings file from Simulation Parameters. |

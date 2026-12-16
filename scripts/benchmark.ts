import { DEFAULT_CONFIG, cloneConfig } from "@/engine/config";
import { HoffmanSimulation } from "@/engine/simulation";

function bench(
  label: string,
  gridSize: number,
  agents: number,
  maxAgents: number,
  steps: number,
): void {
  const cfg = cloneConfig(DEFAULT_CONFIG);
  cfg.grid_size = gridSize;
  cfg.num_agents = agents;
  cfg.max_agents = maxAgents;
  cfg.num_steps = steps;
  cfg.seed = 42;

  const sim = new HoffmanSimulation(cfg);
  const res = sim.run(steps);
  console.log(
    `${label.padEnd(36)} | ${String(res.totalSteps).padStart(5)} steps | ${res.totalTimeMs
      .toFixed(1)
      .padStart(7)} ms | ${Math.round(res.stepsPerSecond).toLocaleString().padStart(8)} steps/sec`,
  );
}

console.log("\nHoffman FBT Lab - SoA TypedArray Single-Thread Engine Benchmark\n");
bench("Default (20x20, 60->120 agents)", 20, 60, 120, 5000);
bench("Medium  (35x35, 150->300 agents)", 35, 150, 300, 2000);
bench("Dense   (50x50, 300->500 agents)", 50, 300, 500, 1000);
console.log("");

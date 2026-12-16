import { DEFAULT_CONFIG, cloneConfig } from "@/engine/config";
import { stateFingerprint } from "@/engine/fingerprint";
import { HoffmanSimulation } from "@/engine/simulation";
import { buildSnapshot } from "@/engine/snapshot";
import { describe, expect, it } from "vitest";

describe("Determinism, observer purity, and unbiased selection invariants", () => {
  it("produces byte-identical stateFingerprint and PRNG state for identical seeds including seed=0", () => {
    for (const seed of [0, 42, 99991]) {
      const cfg = cloneConfig(DEFAULT_CONFIG);
      cfg.seed = seed;
      cfg.num_steps = 150;

      const simA = new HoffmanSimulation(cfg);
      const simB = new HoffmanSimulation(cfg);
      simA.run(150);
      simB.run(150);

      expect(stateFingerprint(simA)).toBe(stateFingerprint(simB));
      expect(simA.rng.stateHex()).toBe(simB.rng.stateHex());
    }
  });

  it("enforces strict observer purity: snapshots, captureRecords, and evolvingBandRecall NEVER alter state or RNG", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.seed = 777;
    cfg.num_steps = 120;

    // Reference headless run (no snapshots, captureRecords=false)
    const headless = new HoffmanSimulation(cfg);
    headless.captureRecords = false;
    headless.run(120);

    // Observed run (captureRecords=true, snapshots & recall reads every single step + turbo bursts)
    const observed = new HoffmanSimulation(cfg);
    observed.captureRecords = true;
    for (let step = 0; step < 120; step++) {
      const st = observed.runOneStep(step);
      const snap = buildSnapshot(observed, st);
      observed.evolvingBandRecall();
      // Extra snapshot reads while "paused"
      if (step % 15 === 0) {
        buildSnapshot(observed, st);
        buildSnapshot(observed, st);
      }
      expect(snap.step).toBe(step + 1);
    }

    expect(stateFingerprint(observed)).toBe(stateFingerprint(headless));
    expect(observed.rng.stateHex()).toBe(headless.rng.stateHex());
    expect(observed.countByKind()).toEqual(headless.countByKind());
  });

  it("respects mutation_respects_initial_types when enabled", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.seed = 17;
    cfg.initial_agent_types = ["truth", "evolving_ui"];
    cfg.mutation_respects_initial_types = true;
    cfg.mutation_rate = 0.25;
    cfg.num_steps = 300;

    const sim = new HoffmanSimulation(cfg);
    for (let s = 0; s < 300; s++) {
      sim.runOneStep(s);
      expect(sim.countByKind().ui).toBe(0);
    }
  });

  it("tracks carrying-capacity culling in deathsByKind accurately", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.seed = 123;
    cfg.num_agents = 30;
    cfg.max_agents = 30;
    cfg.reproduction_energy_threshold = 90;
    cfg.reproduction_energy_cost = 20;
    cfg.payoff.good_bands = [[0, 255]]; // everyone gains energy and reproduces immediately

    const sim = new HoffmanSimulation(cfg);
    const st = sim.runOneStep(0);
    const totalDeathsByKind =
      st.deathsByKind.truth + st.deathsByKind.ui + st.deathsByKind.evolving_ui;
    expect(st.reproductions).toBeGreaterThan(0);
    expect(st.deaths).toBeGreaterThan(0);
    expect(totalDeathsByKind).toBe(st.deaths);
    expect(sim.agentCount).toBe(30);
  });

  it("does not exhibit slot-order tie-breaking bias in neutral identical-fitness selection", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.grid_size = 10;
    cfg.num_agents = 60;
    cfg.max_agents = 60;
    cfg.initial_agent_types = ["truth", "ui"];
    cfg.mutation_rate = 0.0;
    cfg.exploration_rate = 0.0;
    cfg.perception.truth_cost = 0.0;
    cfg.perception.ui_cost = 0.0;
    cfg.payoff.good_bands = [[0, 255]];
    cfg.payoff.noise = 0.0;
    cfg.reproduction_energy_threshold = 105;
    cfg.reproduction_energy_cost = 40;

    let truthTotal = 0;
    let uiTotal = 0;
    for (let seed = 1; seed <= 30; seed++) {
      cfg.seed = seed;
      const sim = new HoffmanSimulation(cfg);
      sim.run(80);
      const counts = sim.countByKind();
      truthTotal += counts.truth;
      uiTotal += counts.ui;
    }
    const truthShare = truthTotal / (truthTotal + uiTotal);
    // Under a symmetric 50/50 neutral world, truth share must stay near 0.50 (no slot bias)
    expect(truthShare).toBeGreaterThan(0.38);
    expect(truthShare).toBeLessThan(0.62);
  });

  it("advances sim.stepCount when runOneStep() is called without an explicit stepIndex (Issue #19)", () => {
    const cfg = cloneConfig(DEFAULT_CONFIG);
    cfg.seed = 9;
    const sim = new HoffmanSimulation(cfg);
    sim.runOneStep();
    expect(sim.stepCount).toBe(0);
    expect(sim.environment.stepCount).toBe(1);
    sim.runOneStep();
    expect(sim.stepCount).toBe(1);
    expect(sim.environment.stepCount).toBe(2);
    sim.runOneStep();
    expect(sim.stepCount).toBe(2);
    expect(sim.environment.stepCount).toBe(3);
  });
});

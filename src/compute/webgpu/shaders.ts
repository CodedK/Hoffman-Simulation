/**
 * WGSL compute shaders for batched (B x N) Hoffman Fitness-Beats-Truth simulation.
 *
 * Parity guarantees:
 *  - Deterministic counter-based Philox4x32-10 RNG keyed by (seed, step, batch, slot)
 *  - Identical perception (truth magnitude bins, UI good bands, evolving_ui 1..4 bands)
 *  - Identical shared learning-based decision rule (noise-free learning, noisy harvest, post-move explore)
 *  - Uniform random tie-break permutation BEFORE fitness-elitist 80/20 carrying-capacity selection
 *    (eliminates slot-order bias, matching CPU & PyTorch Issue #17 parity)
 *  - Dynamic environment evolution (major shifts + 10-step minor drift + seasonal payoff LUT)
 */

export const HOFFMAN_WGSL_SHADER = /* wgsl */ `
struct SimParams {
  num_runs: u32,
  grid_size: u32,
  max_agents: u32,
  num_categories: u32,
  truth_bins: u32,
  env_update_freq: u32,
  step_count: u32,
  base_seed: u32,

  truth_cost: f32,
  ui_cost: f32,
  energy_loss_move: f32,
  repro_threshold: f32,

  repro_cost: f32,
  mutation_rate: f32,
  exploration_rate: f32,
  decision_epsilon: f32,

  payoff_noise: f32,
  env_volatility: f32,
  catastrophe_freq: f32,
  mutation_respects_init: u32,

  // Mutation target table packed per kind k in {0,1,2}:
  // low 8 bits = count, next 8 = target0, next 8 = target1
  mut_table_0: u32,
  mut_table_1: u32,
  mut_table_2: u32,
  _pad: u32,
};

struct AgentState {
  active: u32,
  kind: u32,
  x: u32,
  y: u32,
  energy: f32,
  age: u32,
  offspring: u32,
  cumulative_gain: f32,
  band_count: u32,
  // 4 heritable bands packed as (lo | (hi << 8))
  b0: u32,
  b1: u32,
  b2: u32,
  b3: u32,
  _p0: u32,
  _p1: u32,
  _p2: u32,
};

@group(0) @binding(0) var<uniform> params: SimParams;
@group(0) @binding(1) var<storage, read_write> grids: array<u32>;
@group(0) @binding(2) var<storage, read_write> agents: array<AgentState>; // size B * 2 * max_agents
@group(0) @binding(3) var<storage, read_write> learned_mean: array<f32>;  // size B * 2 * max_agents * num_categories
@group(0) @binding(4) var<storage, read_write> learned_count: array<u32>; // size B * 2 * max_agents * num_categories
@group(0) @binding(5) var<storage, read> payoff_lut: array<f32>;          // size 256
@group(0) @binding(6) var<storage, read> good_lut: array<u32>;            // size 256
@group(0) @binding(7) var<storage, read_write> extinction_step: array<i32>; // size B
@group(0) @binding(8) var<storage, read_write> scratch_order: array<u32>;   // size B * 2 * max_agents
@group(0) @binding(9) var<storage, read_write> scratch_fit: array<f32>;     // size B * 2 * max_agents

// --- Philox4x32-10 deterministic counter-based PRNG ---
fn mul_hi_lo(a: u32, b: u32) -> vec2<u32> {
  let a_lo = a & 0xffffu;
  let a_hi = a >> 16u;
  let b_lo = b & 0xffffu;
  let b_hi = b >> 16u;

  let p0 = a_lo * b_lo;
  let p1 = a_lo * b_hi;
  let p2 = a_hi * b_lo;
  let p3 = a_hi * b_hi;

  let mid1 = (p0 >> 16u) + (p1 & 0xffffu) + (p2 & 0xffffu);
  let lo = (p0 & 0xffffu) | ((mid1 & 0xffffu) << 16u);
  let hi = p3 + (p1 >> 16u) + (p2 >> 16u) + (mid1 >> 16u);
  return vec2<u32>(lo, hi);
}

fn philox4x32(c0_in: u32, c1_in: u32, c2_in: u32, c3_in: u32, k0_in: u32, k1_in: u32) -> vec4<u32> {
  var c0 = c0_in;
  var c1 = c1_in;
  var c2 = c2_in;
  var c3 = c3_in;
  var k0 = k0_in;
  var k1 = k1_in;

  for (var r: u32 = 0u; r < 10u; r = r + 1u) {
    let p0 = mul_hi_lo(0xD2511F53u, c0);
    let p1 = mul_hi_lo(0xCD9E8D57u, c2);
    let n0 = p1.y ^ c1 ^ k0;
    let n1 = p1.x;
    let n2 = p0.y ^ c3 ^ k1;
    let n3 = p0.x;
    c0 = n0;
    c1 = n1;
    c2 = n2;
    c3 = n3;
    k0 = k0 + 0x9E3779B9u;
    k1 = k1 + 0xBB67AE85u;
  }
  return vec4<u32>(c0, c1, c2, c3);
}

fn u32_to_f01(v: u32) -> f32 {
  return f32(v >> 8u) * (1.0 / 16777216.0);
}

fn u32_range(v: u32, lo: i32, hi: i32) -> i32 {
  if (hi <= lo) { return lo; }
  let span = u32(hi - lo + 1);
  return lo + i32(v % span);
}

fn pack_band(lo: u32, hi: u32) -> u32 {
  return (lo & 255u) | ((hi & 255u) << 8u);
}

fn get_band(a: AgentState, idx: u32) -> vec2<u32> {
  var packed: u32 = a.b0;
  if (idx == 1u) { packed = a.b1; }
  else if (idx == 2u) { packed = a.b2; }
  else if (idx == 3u) { packed = a.b3; }
  return vec2<u32>(packed & 255u, (packed >> 8u) & 255u);
}

fn mutate_kind(k: u32, r_mut: f32, r_pick: u32) -> u32 {
  if (r_mut >= params.mutation_rate) { return k; }
  var packed = params.mut_table_0;
  if (k == 1u) { packed = params.mut_table_1; }
  else if (k == 2u) { packed = params.mut_table_2; }
  let cnt = packed & 255u;
  if (cnt == 0u) { return k; }
  let t0 = (packed >> 8u) & 255u;
  if (cnt == 1u) { return t0; }
  let t1 = (packed >> 16u) & 255u;
  if ((r_pick & 1u) == 0u) { return t0; }
  return t1;
}

fn dir_dx(d: u32) -> i32 {
  switch (d) {
    case 0u, 4u, 6u: { return 1; }
    case 1u, 5u, 7u: { return -1; }
    default: { return 0; }
  }
}

fn dir_dy(d: u32) -> i32 {
  switch (d) {
    case 2u, 4u, 7u: { return 1; }
    case 3u, 5u, 6u: { return -1; }
    default: { return 0; }
  }
}

// --- PASS 1: All B * N agents perceive, learn, decide, act, and reproduce in parallel ---
@compute @workgroup_size(64)
fn step_agents(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let b = gid.y;
  let N = params.max_agents;
  if (i >= N || b >= params.num_runs) { return; }

  let stride = 2u * N;
  let slot = b * stride + i;
  let off_slot = b * stride + N + i;
  let K = params.num_categories;
  let G = params.grid_size;
  let grid_base = b * G * G;

  // Clear offspring slot by default
  agents[off_slot].active = 0u;

  var a = agents[slot];
  if (a.active == 0u) { return; }
  if (a.energy <= 0.0) {
    a.active = 0u;
    agents[slot] = a;
    return;
  }

  let w = grids[grid_base + a.x * G + a.y];
  var cat: u32 = 0u;
  var p_cost: f32 = params.ui_cost;

  if (a.kind == 0u) {
    cat = min(params.truth_bins - 1u, (w * params.truth_bins) / 256u);
    p_cost = params.truth_cost;
  } else if (a.kind == 1u) {
    cat = good_lut[w];
  } else {
    var good: u32 = 0u;
    for (var bi: u32 = 0u; bi < a.band_count; bi = bi + 1u) {
      let bd = get_band(a, bi);
      if (w >= bd.x && w <= bd.y) {
        good = 1u;
        break;
      }
    }
    cat = good;
  }

  // Pay perception cost every step
  a.energy = a.energy - p_cost;

  // Noise-free incremental category learning
  let l_idx = slot * K + cat;
  let next_cnt = learned_count[l_idx] + 1u;
  let prev_mean = learned_mean[l_idx];
  let base_payoff = payoff_lut[w];
  let next_mean = prev_mean + (base_payoff - prev_mean) / f32(next_cnt);
  learned_count[l_idx] = next_cnt;
  learned_mean[l_idx] = next_mean;

  // Shared learning-based decision rule: 0=explore, 1=stay, 2=move
  let rnd0 = philox4x32(params.step_count, b, i, 0u, params.base_seed, 0x1337u);
  var action: u32 = 0u;
  if (u32_to_f01(rnd0.x) < params.exploration_rate) {
    action = 0u;
  } else if (next_mean > params.decision_epsilon) {
    action = 1u;
  } else if (next_mean < -params.decision_epsilon) {
    action = 2u;
  } else {
    action = 0u;
  }

  // Movement & post-move payoff harvest
  if (action != 1u) {
    let dir = rnd0.y & 7u;
    let nx = (i32(a.x) + dir_dx(dir) + i32(G)) % i32(G);
    let ny = (i32(a.y) + dir_dy(dir) + i32(G)) % i32(G);
    a.x = u32(nx);
    a.y = u32(ny);
    a.energy = a.energy - params.energy_loss_move;
  }

  if (action != 2u) {
    let post_w = grids[grid_base + a.x * G + a.y];
    var realized = payoff_lut[post_w];
    if (params.payoff_noise > 0.0) {
      let noise_u = (u32_to_f01(rnd0.z) * 2.0 - 1.0) * params.payoff_noise;
      realized = realized + noise_u;
    }
    if (realized > 0.0) {
      a.cumulative_gain = a.cumulative_gain + realized;
    }
    a.energy = a.energy + realized;
  }

  a.age = a.age + 1u;

  // Reproduction
  if (a.energy >= params.repro_threshold) {
    a.energy = a.energy - params.repro_cost;
    a.offspring = a.offspring + 1u;

    let rnd1 = philox4x32(params.step_count, b, i, 1u, params.base_seed, 0xCAFEu);
    let off_kind = mutate_kind(a.kind, u32_to_f01(rnd1.x), rnd1.y);

    var child: AgentState;
    child.active = select(0u, 1u, params.repro_cost > 0.0);
    child.kind = off_kind;
    child.x = a.x;
    child.y = a.y;
    child.energy = params.repro_cost;
    child.age = 0u;
    child.offspring = 0u;
    child.cumulative_gain = 0.0;
    child.band_count = 0u;
    child.b0 = 0u;
    child.b1 = 0u;
    child.b2 = 0u;
    child.b3 = 0u;
    child._p0 = 0u;
    child._p1 = 0u;
    child._p2 = 0u;

    if (off_kind == 2u) {
      let rnd2 = philox4x32(params.step_count, b, i, 2u, params.base_seed, 0xBEEFu);
      let rnd3 = philox4x32(params.step_count, b, i, 3u, params.base_seed, 0xF00Du);
      if (a.kind == 2u) {
        var cnt = a.band_count;
        var bs = array<u32, 4>(a.b0, a.b1, a.b2, a.b3);
        let b_rate = min(1.0, params.mutation_rate * 3.0);
        for (var bi: u32 = 0u; bi < cnt; bi = bi + 1u) {
          let rb = philox4x32(params.step_count, b, i, 10u + bi, params.base_seed, 0x7777u);
          if (u32_to_f01(rb.x) < b_rate) {
            let cur_lo = i32(bs[bi] & 255u);
            let cur_hi = i32((bs[bi] >> 8u) & 255u);
            let nlo = clamp(cur_lo + u32_range(rb.y, -16, 16), 0, 247);
            let nhi = max(nlo + 8, clamp(cur_hi + u32_range(rb.z, -16, 16), 0, 255));
            bs[bi] = pack_band(u32(nlo), u32(nhi));
          }
        }
        if (u32_to_f01(rnd2.x) < params.mutation_rate && cnt < 4u) {
          let lo = u32(u32_range(rnd2.y, 0, 240));
          let hi = min(255u, lo + u32(u32_range(rnd2.z, 8, 64)));
          bs[cnt] = pack_band(lo, hi);
          cnt = cnt + 1u;
        } else if (u32_to_f01(rnd2.w) < params.mutation_rate && cnt > 1u) {
          let drop_idx = rnd3.x % cnt;
          for (var j: u32 = drop_idx; j < cnt - 1u; j = j + 1u) {
            bs[j] = bs[j + 1u];
          }
          cnt = cnt - 1u;
        }
        child.band_count = cnt;
        child.b0 = bs[0];
        child.b1 = bs[1];
        child.b2 = bs[2];
        child.b3 = bs[3];
      } else {
        let lo0 = u32(u32_range(rnd2.x, 0, 240));
        let hi0 = min(255u, lo0 + u32(u32_range(rnd2.y, 8, 64)));
        let lo1 = u32(u32_range(rnd3.x, 0, 240));
        let hi1 = min(255u, lo1 + u32(u32_range(rnd3.y, 8, 64)));
        child.band_count = 2u;
        child.b0 = pack_band(lo0, hi0);
        child.b1 = pack_band(lo1, hi1);
      }
    }

    agents[off_slot] = child;
    let child_lbase = off_slot * K;
    for (var c: u32 = 0u; c < K; c = c + 1u) {
      learned_mean[child_lbase + c] = 0.0;
      learned_count[child_lbase + c] = 0u;
    }
  }

  if (a.energy <= 0.0) {
    a.active = 0u;
  }
  agents[slot] = a;
}

// --- PASS 2: Per-batch uniform tie-broken 80/20 carrying-capacity selection & compaction ---
@compute @workgroup_size(64)
fn select_survivors(@builtin(global_invocation_id) gid: vec3<u32>) {
  let b = gid.x;
  if (b >= params.num_runs) { return; }

  let N = params.max_agents;
  let stride = 2u * N;
  let base = b * stride;
  let K = params.num_categories;

  // Gather active candidates into scratch_order[base..base+alive_cnt)
  var alive_cnt: u32 = 0u;
  for (var i: u32 = 0u; i < stride; i = i + 1u) {
    let a = agents[base + i];
    if (a.active != 0u) {
      scratch_order[base + alive_cnt] = i;
      scratch_fit[base + i] = max(0.0, a.energy) + 5.0 * f32(a.offspring);
      alive_cnt = alive_cnt + 1u;
    }
  }

  if (alive_cnt == 0u) {
    if (extinction_step[b] < 0) {
      extinction_step[b] = i32(params.step_count + 1u);
    }
    return;
  }

  if (alive_cnt > N) {
    // 1. Uniform Fisher-Yates permutation BEFORE sort to eliminate slot-order tie bias
    for (var i: u32 = alive_cnt - 1u; i > 0u; i = i - 1u) {
      let r = philox4x32(params.step_count, b, i, 40u, params.base_seed, 0x9999u);
      let j = r.x % (i + 1u);
      let tmp = scratch_order[base + i];
      scratch_order[base + i] = scratch_order[base + j];
      scratch_order[base + j] = tmp;
    }

    // 2. Deterministic elitist selection: pick top elite_count by fitness (stable insertion/selection)
    let elite_count = u32(f32(N) * 0.8);
    for (var s: u32 = 0u; s < elite_count; s = s + 1u) {
      var best_pos = s;
      var best_fit = scratch_fit[base + scratch_order[base + s]];
      for (var j: u32 = s + 1u; j < alive_cnt; j = j + 1u) {
        let f = scratch_fit[base + scratch_order[base + j]];
        if (f > best_fit) {
          best_fit = f;
          best_pos = j;
        }
      }
      if (best_pos != s) {
        let tmp = scratch_order[base + s];
        scratch_order[base + s] = scratch_order[base + best_pos];
        scratch_order[base + best_pos] = tmp;
      }
    }

    // 3. Uniform random drift for remaining N - elite_count slots
    let drift_slots = N - elite_count;
    for (var d: u32 = 0u; d < drift_slots; d = d + 1u) {
      let rem = alive_cnt - (elite_count + d);
      let r = philox4x32(params.step_count, b, d, 50u, params.base_seed, 0xAAAAu);
      let pick = elite_count + d + (r.x % rem);
      let tmp = scratch_order[base + elite_count + d];
      scratch_order[base + elite_count + d] = scratch_order[base + pick];
      scratch_order[base + pick] = tmp;
    }
    alive_cnt = N;
  }

  // Mark survivors in scratch_fit (1.0 = keep, 0.0 = culled)
  for (var i: u32 = 0u; i < stride; i = i + 1u) {
    scratch_fit[base + i] = 0.0;
  }
  for (var s: u32 = 0u; s < alive_cnt; s = s + 1u) {
    let idx = scratch_order[base + s];
    scratch_fit[base + idx] = 1.0;
  }

  // Deactivate culled slots in [0..N)
  for (var i: u32 = 0u; i < N; i = i + 1u) {
    if (scratch_fit[base + i] < 0.5) {
      agents[base + i].active = 0u;
    }
  }

  // Compact surviving offspring from [N..2N) into free slots in [0..N)
  var dst: u32 = 0u;
  for (var src: u32 = N; src < stride; src = src + 1u) {
    if (scratch_fit[base + src] > 0.5) {
      while (dst < N && agents[base + dst].active != 0u) {
        dst = dst + 1u;
      }
      if (dst < N) {
        agents[base + dst] = agents[base + src];
        let src_l = (base + src) * K;
        let dst_l = (base + dst) * K;
        for (var c: u32 = 0u; c < K; c = c + 1u) {
          learned_mean[dst_l + c] = learned_mean[src_l + c];
          learned_count[dst_l + c] = learned_count[src_l + c];
        }
        agents[base + src].active = 0u;
        dst = dst + 1u;
      }
    }
  }
}

// --- PASS 3: Dynamic environment evolution (major shifts + 10-step minor drift) ---
@compute @workgroup_size(64)
fn evolve_environment(@builtin(global_invocation_id) gid: vec3<u32>) {
  let b = gid.x;
  if (b >= params.num_runs) { return; }

  let next_step = params.step_count + 1u;
  let G = params.grid_size;
  let cell_count = G * G;
  let gbase = b * cell_count;
  let vol = max(0.0, params.env_volatility);

  // Periodic major shift
  if (params.env_update_freq > 0u && (next_step % params.env_update_freq) == 0u) {
    let change_pct = clamp(0.05 + vol * (0.4 - 0.05) * 0.5, 0.05, 0.4);
    let num_changes = u32(f32(cell_count) * change_pct);
    let r0 = philox4x32(next_step, b, 0u, 80u, params.base_seed, 0x5555u);
    let shift_type = r0.x & 3u;

    if (shift_type == 0u) {
      let max_chg = max(0, i32(30.0 * vol));
      for (var k: u32 = 0u; k < num_changes; k = k + 1u) {
        let rk = philox4x32(next_step, b, k, 81u, params.base_seed, 0x5556u);
        let idx = rk.x % cell_count;
        let d = u32_range(rk.y, -max_chg, max_chg);
        let nv = clamp(i32(grids[gbase + idx]) + d, 0, 255);
        grids[gbase + idx] = u32(nv);
      }
    } else if (shift_type == 1u && vol > 0.0) {
      let blend_lo = clamp(0.3 * vol, 0.0, 1.0);
      let blend_hi = max(blend_lo, clamp(0.8 * vol, 0.0, 1.0));
      let patch_val = f32(r0.y & 255u);
      for (var idx: u32 = 0u; idx < cell_count; idx = idx + 1u) {
        let rk = philox4x32(next_step, b, idx, 82u, params.base_seed, 0x5557u);
        if (u32_to_f01(rk.x) < change_pct) {
          let blend = blend_lo + (blend_hi - blend_lo) * u32_to_f01(rk.y);
          let nv = clamp(i32(f32(grids[gbase + idx]) * (1.0 - blend) + patch_val * blend), 0, 255);
          grids[gbase + idx] = u32(nv);
        }
      }
    } else if (shift_type == 2u && vol > 0.0) {
      let dir = r0.y % 3u;
      let intensity = vol * (0.5 + 1.5 * u32_to_f01(r0.z));
      for (var x: u32 = 0u; x < G; x = x + 1u) {
        for (var y: u32 = 0u; y < G; y = y + 1u) {
          var factor: f32 = 0.0;
          if (dir == 0u) { factor = (f32(x) / f32(G)) * intensity; }
          else if (dir == 1u) { factor = (f32(y) / f32(G)) * intensity; }
          else { factor = (f32(x + y) / f32(2u * G)) * intensity; }
          let d = i32((factor - 0.5) * 60.0 * vol);
          let idx = x * G + y;
          grids[gbase + idx] = u32(clamp(i32(grids[gbase + idx]) + d, 0, 255));
        }
      }
    } else if (shift_type == 3u && u32_to_f01(r0.y) < params.catastrophe_freq) {
      let aff_pct = clamp(u32_to_f01(r0.z) * 0.4 * vol + 0.2 * vol, 0.0, 1.0);
      let aff_cells = u32(f32(cell_count) * aff_pct);
      let cat_kind = r0.w % 3u;
      let drought_hi = clamp(i32(80.0 * vol), 0, 255);
      let abund_lo = clamp(i32(255.0 - 75.0 * vol), 0, 255);
      for (var k: u32 = 0u; k < aff_cells; k = k + 1u) {
        let rk = philox4x32(next_step, b, k, 83u, params.base_seed, 0x5558u);
        let idx = rk.x % cell_count;
        if (cat_kind == 0u) {
          grids[gbase + idx] = u32(u32_range(rk.y, 0, drought_hi));
        } else if (cat_kind == 1u) {
          grids[gbase + idx] = u32(u32_range(rk.y, abund_lo, 255));
        } else {
          grids[gbase + idx] = rk.y & 255u;
        }
      }
    }
  }

  // Continuous minor drift every 10 steps
  if ((next_step % 10u) == 0u) {
    let drift_pct = clamp(0.005 + vol * (0.03 - 0.005) * 0.5, 0.005, 0.03);
    let num_drift = max(1u, u32(f32(cell_count) * drift_pct));
    let max_drift = max(0, i32(5.0 * vol));
    if (max_drift > 0) {
      for (var k: u32 = 0u; k < num_drift; k = k + 1u) {
        let rk = philox4x32(next_step, b, k, 90u, params.base_seed, 0x6666u);
        let idx = rk.x % cell_count;
        let d = u32_range(rk.y, -max_drift, max_drift);
        grids[gbase + idx] = u32(clamp(i32(grids[gbase + idx]) + d, 0, 255));
      }
    }
  }
}
`;

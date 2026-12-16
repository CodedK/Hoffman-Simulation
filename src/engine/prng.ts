/**
 * Deterministic xoshiro128** PRNG with SplitMix32 seeding and serializable state.
 *
 * Math.random() is never used in the simulation engine so every run is 100%
 * reproducible across headless, live, paused, stepped, and turbo modes.
 */

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function splitMix32(seedState: { s: number }): number {
  seedState.s = (seedState.s + 0x9e3779b9) >>> 0;
  let z = seedState.s;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export class SeededRng {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(seed: number) {
    const normalized = Math.trunc(seed) >>> 0;
    const state = { s: normalized };
    this.s0 = splitMix32(state);
    this.s1 = splitMix32(state);
    this.s2 = splitMix32(state);
    this.s3 = splitMix32(state);
    // Guarantee non-zero state vector
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) {
      this.s0 = 0x6d2b79f5;
    }
  }

  /** Return a fresh 4-word copy of internal PRNG state (observer-purity checks). */
  getState(): Uint32Array {
    return new Uint32Array([this.s0, this.s1, this.s2, this.s3]);
  }

  setState(state: Uint32Array): void {
    if (state.length !== 4) {
      throw new Error(`Expected 4 uint32 words for SeededRng state, got ${state.length}`);
    }
    this.s0 = state[0]! >>> 0;
    this.s1 = state[1]! >>> 0;
    this.s2 = state[2]! >>> 0;
    this.s3 = state[3]! >>> 0;
  }

  stateHex(): string {
    return [this.s0, this.s1, this.s2, this.s3]
      .map((w) => w.toString(16).padStart(8, "0"))
      .join("");
  }

  /** Uniform uint32 in [0, 2^32 - 1]. */
  nextUint32(): number {
    const result = Math.imul(rotl32(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;

    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl32(this.s3, 11);

    return result;
  }

  /** Uniform float in [0, 1). */
  nextFloat(): number {
    return this.nextUint32() * 2.3283064365386963e-10; // 1 / 2^32
  }

  /** Uniform float in [lo, hi). */
  uniform(lo: number, hi: number): number {
    return lo + (hi - lo) * this.nextFloat();
  }

  /** Unbiased integer in [0, maxExclusive). */
  randBelow(maxExclusive: number): number {
    const n = maxExclusive >>> 0;
    if (n <= 1) return 0;
    const threshold = (0x100000000 - n) % n;
    for (;;) {
      const r = this.nextUint32();
      if (r >= threshold) {
        return r % n;
      }
    }
  }

  /** Unbiased inclusive integer in [lo, hi] (matches Python random.randint). */
  randInt(lo: number, hi: number): number {
    if (hi <= lo) return lo;
    return lo + this.randBelow(hi - lo + 1);
  }

  /** In-place Fisher-Yates shuffle of arr[0..length-1]. */
  shuffleInt32(arr: Int32Array, length: number): void {
    for (let i = length - 1; i > 0; i--) {
      const j = this.randBelow(i + 1);
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
  }

  /**
   * Sample `k` distinct elements uniformly without replacement from `pool[offset..offset+count-1]`
   * via partial Fisher-Yates in place on `pool` (zero allocations).
   */
  sampleInPlace(pool: Int32Array, offset: number, count: number, k: number): void {
    const take = Math.min(k, count);
    for (let i = 0; i < take; i++) {
      const j = i + this.randBelow(count - i);
      const a = offset + i;
      const b = offset + j;
      const tmp = pool[a]!;
      pool[a] = pool[b]!;
      pool[b] = tmp;
    }
  }
}

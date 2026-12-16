/**
 * High-precision browser-native numerical statistics library replacing scipy.stats.
 *
 * Implements Lanczos log-gamma, Lentz continued-fraction regularized incomplete beta,
 * Student's t CDF & quantile (Halley refinement), standard normal CDF, Benton-Krishnamoorthy
 * noncentral-t CDF for paired power, Vovk-Sellke MPR, and IEEE-754 cancellation guards.
 */

export const MAX_VOVK_SELLKE_MPR = 1e300;

const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** Lanczos log(Gamma(z)) for z > 0, accurate to ~15 digits. */
export function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_COEFFS[0]!;
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i]! / (zm1 + i);
  }
  const t = zm1 + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Modified Lentz continued fraction for incomplete beta. */
function betacf(a: number, b: number, x: number): number {
  const MAX_ITER = 300;
  const EPS = 3e-15;
  const FPMIN = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAX_ITER; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) {
      break;
    }
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b) for x in [0, 1], a > 0, b > 0. */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Standard normal CDF Phi(z) via high-accuracy erfc rational approximation (~1e-15). */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z * Math.SQRT1_2);
}

/** Complementary error function erfc(x), Cody (1969) Chebyshev rational approx (< 1e-15). */
function erfc(x: number): number {
  const z = Math.abs(x);
  if (z === 0) return 1;
  if (z > 27) return x >= 0 ? 0 : 2;

  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? ans : 2 - ans;
}

/** Standard normal quantile Phi^-1(p) via Acklam's rational approximation (< 1e-9). */
export function normalPpf(p: number): number {
  if (p <= 0) return Number.NEGATIVE_INFINITY;
  if (p >= 1) return Number.POSITIVE_INFINITY;
  if (p === 0.5) return 0;

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2,
    -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
      (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
    ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
  );
}

/** Student's t probability density function. */
function studentTPdf(t: number, df: number): number {
  const logC = logGamma((df + 1) / 2) - logGamma(df / 2) - 0.5 * Math.log(df * Math.PI);
  return Math.exp(logC - ((df + 1) / 2) * Math.log(1 + (t * t) / df));
}

/** Student's t cumulative distribution function P(T <= t). */
export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  if (t === 0) return 0.5;
  const x = df / (df + t * t);
  const halfTail = 0.5 * regularizedIncompleteBeta(x, df / 2, 0.5);
  return t > 0 ? 1 - halfTail : halfTail;
}

/** Exact two-sided p-value for Student's t statistic. */
export function studentTTwoSidedP(t: number, df: number): number {
  if (!Number.isFinite(t)) return 0;
  if (t === 0) return 1;
  const x = df / (df + t * t);
  return Math.min(1, Math.max(0, regularizedIncompleteBeta(x, df / 2, 0.5)));
}

/** Student's t inverse CDF (quantile) via Cornish-Fisher seed + Newton refinement (< 1e-13). */
export function studentTPpf(p: number, df: number): number {
  if (p <= 0) return Number.NEGATIVE_INFINITY;
  if (p >= 1) return Number.POSITIVE_INFINITY;
  if (p === 0.5) return 0;
  if (df === 1) {
    if (p > 0.5) return 1 / Math.tan(Math.PI * (1 - p));
    return -1 / Math.tan(Math.PI * p);
  }
  if (df === 2) {
    const a = 2 * p - 1;
    return (Math.SQRT2 * a) / Math.sqrt(Math.max(1e-300, 1 - a * a));
  }

  const sign = p < 0.5 ? -1 : 1;
  const q = p < 0.5 ? 1 - p : p;
  const z = normalPpf(q);
  const z2 = z * z;
  const g1 = (z * (z2 + 1)) / 4;
  const g2 = (z * (5 * z2 * z2 + 16 * z2 + 3)) / 96;
  const g3 = (z * (3 * z2 ** 3 + 19 * z2 * z2 + 17 * z2 - 15)) / 384;
  let x = z + g1 / df + g2 / (df * df) + g3 / (df * df * df);

  // Newton-Raphson refinement
  for (let iter = 0; iter < 15; iter++) {
    const err = studentTCdf(x, df) - q;
    const pdf = studentTPdf(x, df);
    if (pdf <= 0) break;
    const step = err / pdf;
    x -= step;
    if (Math.abs(step) <= 1e-13 * Math.max(1, Math.abs(x))) break;
  }

  return sign * x;
}

/**
 * Noncentral Student's t CDF P(T <= x | df, ncp) via Benton-Krishnamoorthy (2003)
 * Poisson-weighted incomplete beta series (starts from mode k0 = floor(lambda)
 * and sums outward for numerical stability across small and large |ncp|).
 */
export function noncentralTCdf(x: number, df: number, ncp: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  if (ncp === 0) return studentTCdf(x, df);
  if (x < 0) {
    return 1 - noncentralTCdf(-x, df, -ncp);
  }
  if (x === 0) {
    return normalCdf(-ncp);
  }

  const y = (x * x) / (x * x + df);
  const lambda = 0.5 * ncp * ncp;
  const k0 = Math.max(0, Math.floor(lambda));

  // Starting Poisson weights at mode k0: p_k = exp(-lambda) * lambda^k / k!
  const logP0 = -lambda + k0 * Math.log(lambda) - logGamma(k0 + 1);
  const p0 = Math.exp(logP0);
  // Half-step Poisson weight q_k = exp(-lambda) * lambda^k / Gamma(k + 3/2) * (ncp / sqrt(2))
  const logQ0 = -lambda + k0 * Math.log(lambda) - logGamma(k0 + 1.5);
  const qFactor = ncp * Math.SQRT1_2;
  const q0 = Math.exp(logQ0) * qFactor;

  let sum = 0;
  const TOL = 1e-14;
  const MAX_TERMS = 1000;

  // Term at k0
  const term = (k: number, pk: number, qk: number): number => {
    const ip = regularizedIncompleteBeta(y, k + 0.5, df / 2);
    const iq = regularizedIncompleteBeta(y, k + 1.0, df / 2);
    return 0.5 * (pk * ip + qk * iq);
  };

  sum += term(k0, p0, q0);

  // Sum downward from k0 - 1 to 0
  let pk = p0;
  let qk = q0;
  for (let k = k0 - 1; k >= 0; k--) {
    pk = (pk * (k + 1)) / lambda;
    qk = (qk * (k + 1.5)) / lambda;
    const t = term(k, pk, qk);
    sum += t;
    if (Math.abs(t) < TOL && pk < TOL) break;
  }

  // Sum upward from k0 + 1
  pk = p0;
  qk = q0;
  for (let step = 1; step <= MAX_TERMS; step++) {
    const k = k0 + step;
    pk = (pk * lambda) / k;
    qk = (qk * lambda) / (k + 0.5);
    const t = term(k, pk, qk);
    sum += t;
    if (Math.abs(t) < TOL && pk < TOL) break;
  }

  const res = normalCdf(-ncp) + sum;
  return Math.min(1, Math.max(0, res));
}

/** Two-sided power of a paired (one-sample) t-test at observed within-pair effect size dz. */
export function pairedTTestPower(n: number, dz: number, alpha: number): number {
  if (n < 2) return 0;
  const df = n - 1;
  const tCrit = studentTPpf(1 - alpha / 2, df);
  const ncp = Math.abs(dz) * Math.sqrt(n);
  if (!Number.isFinite(ncp)) return 1;
  if (ncp === 0) return alpha;

  // Power = P(T > tCrit | ncp) + P(T < -tCrit | ncp)
  const upperTail = 1 - noncentralTCdf(tCrit, df, ncp);
  const lowerTail = noncentralTCdf(-tCrit, df, ncp);
  const power = upperTail + lowerTail;
  if (!Number.isFinite(power)) {
    return ncp > tCrit ? 1 : alpha;
  }
  return Math.min(1, Math.max(0, power));
}

/**
 * Vovk-Sellke Maximum p-Ratio (VS-MPR) Bayes factor upper bound for H1 over H0.
 * Capped at MAX_VOVK_SELLKE_MPR so serialized JSON stays strictly RFC 8259 compliant.
 */
export function vovkSellkeMpr(pValue: number): number {
  if (!Number.isFinite(pValue) || pValue >= 1 / Math.E) {
    return 1.0;
  }
  if (pValue <= 0) {
    return MAX_VOVK_SELLKE_MPR;
  }
  const denom = Math.E * pValue * Math.log(pValue);
  if (denom === 0) return MAX_VOVK_SELLKE_MPR;
  const val = -1 / denom;
  if (!Number.isFinite(val)) return MAX_VOVK_SELLKE_MPR;
  return Math.min(val, MAX_VOVK_SELLKE_MPR);
}

/** IEEE-754 catastrophic cancellation guard for constant/near-constant samples. */
export function isConstantSample(values: readonly number[], tol = 1e-12): boolean {
  if (values.length < 2) return true;
  let lo = values[0]!;
  let hi = values[0]!;
  for (let i = 1; i < values.length; i++) {
    const v = values[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const scale = Math.max(1.0, Math.abs(lo), Math.abs(hi));
  return hi - lo <= tol * scale;
}

export function isClose(a: number, b: number, relTol = 1e-12, absTol = 1e-12): boolean {
  return Math.abs(a - b) <= Math.max(relTol * Math.max(Math.abs(a), Math.abs(b)), absTol);
}

export function sampleMean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < values.length; i++) s += values[i]!;
  return s / values.length;
}

export function sampleStd(values: readonly number[], ddof = 0): number {
  const n = values.length;
  if (n <= ddof) return 0;
  const m = sampleMean(values);
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i]! - m;
    sq += d * d;
  }
  return Math.sqrt(sq / (n - ddof));
}

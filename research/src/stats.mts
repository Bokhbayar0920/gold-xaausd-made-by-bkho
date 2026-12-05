// Small, dependency-free statistics for the Phase 03 evaluation. Deterministic: the bootstrap uses a seeded generator.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mean = (x: number[]) => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : NaN);

export function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (h - lo);
}

/** Gross profit over gross loss. Null when there is no loss (undefined, not infinite). */
export function profitFactor(r: number[]): number | null {
  let win = 0;
  let loss = 0;
  for (const v of r) v > 0 ? (win += v) : (loss -= v);
  return loss > 0 ? win / loss : null;
}

/** Largest peak-to-trough fall of the cumulative sum of the sequence, in the same units (here R). 0 for an empty sequence. */
export function maxDrawdown(seq: number[]): number {
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const v of seq) {
    cum += v;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  return dd;
}

/** Wilson 95% interval for a proportion. */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [NaN, NaN];
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - h) / d, (c + h) / d];
}

/** Cluster bootstrap: resample whole clusters (here UTC weeks) with replacement; percentile 95% interval of `stat`. */
export function clusterBootstrap(values: number[], cluster: number[], reps: number, seed: number, stat: (v: number[]) => number | null): { lo: number | null; hi: number | null; clusters: number } {
  const groups = new Map<number, number[]>();
  values.forEach((v, i) => (groups.get(cluster[i]) ?? groups.set(cluster[i], []).get(cluster[i])!).push(v));
  const g = [...groups.values()];
  if (g.length < 2) return { lo: null, hi: null, clusters: g.length };
  const rnd = mulberry32(seed);
  const draws: number[] = [];
  for (let b = 0; b < reps; b++) {
    const sample: number[] = [];
    for (let c = 0; c < g.length; c++) sample.push(...g[Math.floor(rnd() * g.length)]);
    const s = stat(sample);
    if (s !== null && Number.isFinite(s)) draws.push(s);
  }
  draws.sort((a, b) => a - b);
  return draws.length ? { lo: quantile(draws, 0.025), hi: quantile(draws, 0.975), clusters: g.length } : { lo: null, hi: null, clusters: g.length };
}

/** Start (UTC s) of the Monday-based calendar week containing t. */
export const weekOf = (t: number) => {
  const day = Math.floor(t / 86400);
  return (day - ((day + 3) % 7)) * 86400; // 1970-01-01 was a Thursday
};

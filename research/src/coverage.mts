// Phase 06.2: offline educational experiment. Deterministic SYNTHETIC data with a known population mean (0) show how serial
// dependence changes the empirical coverage of a nominal 95% confidence interval for the mean. No market data, no strategy,
// no sealed reserve: nothing here is read from disk.
import { clusterBootstrap, mean, mulberry32 } from "./stats.mts";

/** AR(1) series x[t] = phi*x[t-1] + e[t], e ~ N(0,1) scaled so the marginal variance is 1 and the population mean is exactly 0. phi = 0 is independent. */
export function ar1Series(n: number, phi: number, rnd: () => number): number[] {
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()); // Box-Muller; 1 - u avoids log(0)
  const scale = Math.sqrt(1 - phi * phi);
  const out: number[] = [];
  let prev = gauss(); // start from the stationary distribution
  for (let i = 0; i < n; i++) {
    prev = i === 0 ? prev : phi * prev + scale * gauss();
    out.push(prev);
  }
  return out;
}

/** Naive interval that assumes independent observations: mean +/- 1.96 * s / sqrt(n). */
export function naiveInterval(x: number[]): [number, number] {
  const m = mean(x);
  const s2 = x.reduce((a, v) => a + (v - m) ** 2, 0) / (x.length - 1);
  const h = 1.959964 * Math.sqrt(s2 / x.length);
  return [m - h, m + h];
}

export interface Coverage {
  phi: number;
  trials: number;
  naive: number;
  blockBootstrap: number;
}

/** Share of `trials` synthetic series whose interval contains the true mean 0, for the naive interval and the block (cluster) bootstrap. */
export function empiricalCoverage(phi: number, o: { n: number; trials: number; block: number; bootReps: number; seed: number }): Coverage {
  const rnd = mulberry32(o.seed);
  const cluster = Array.from({ length: o.n }, (_, i) => Math.floor(i / o.block));
  let naive = 0;
  let boot = 0;
  for (let t = 0; t < o.trials; t++) {
    const x = ar1Series(o.n, phi, rnd);
    const [lo, hi] = naiveInterval(x);
    if (lo <= 0 && 0 <= hi) naive++;
    const b = clusterBootstrap(x, cluster, o.bootReps, o.seed + 1 + t, mean);
    if (b.lo !== null && b.hi !== null && b.lo <= 0 && 0 <= b.hi) boot++;
  }
  return { phi, trials: o.trials, naive: naive / o.trials, blockBootstrap: boot / o.trials };
}

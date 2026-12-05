// Phase 06.2 tests: synthetic, deterministic, no market data.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ar1Series, empiricalCoverage, naiveInterval } from "../research/src/coverage.mts";
import { mean, mulberry32 } from "../research/src/stats.mts";

const opts = { n: 120, trials: 400, block: 12, bootReps: 200, seed: 20260612 };

describe("synthetic interval coverage", () => {
  it("is deterministic for a fixed seed", () => {
    assert.deepEqual(ar1Series(50, 0.5, mulberry32(7)), ar1Series(50, 0.5, mulberry32(7)));
    assert.deepEqual(empiricalCoverage(0.5, { ...opts, trials: 20 }), empiricalCoverage(0.5, { ...opts, trials: 20 }));
  });

  it("generates the intended dependence and a population mean near 0 with unit variance", () => {
    const rnd = mulberry32(1);
    const lag1 = (phi: number) => {
      const x = ar1Series(20000, phi, rnd);
      const m = mean(x);
      const c = (k: number) => mean(x.slice(k).map((v, i) => (v - m) * (x[i] - m)));
      return { m, v: c(0), r: c(1) / c(0) };
    };
    const ind = lag1(0);
    const dep = lag1(0.8);
    assert.ok(Math.abs(ind.r) < 0.03, `independent lag-1 ${ind.r}`);
    assert.ok(Math.abs(dep.r - 0.8) < 0.03, `dependent lag-1 ${dep.r}`);
    assert.ok(Math.abs(dep.v - 1) < 0.1 && Math.abs(dep.m) < 0.15);
  });

  it("starts from the stationary distribution: first values have mean 0 and variance 1 for phi = 0.8", () => {
    const first: number[] = [];
    const second: number[] = [];
    for (let s = 1; s <= 4000; s++) {
      const x = ar1Series(2, 0.8, mulberry32(s));
      first.push(x[0]);
      second.push(x[1]);
    }
    const v = (a: number[]) => mean(a.map((t) => t * t));
    assert.ok(Math.abs(mean(first)) < 0.06 && Math.abs(v(first) - 1) < 0.08, `first ${mean(first)} ${v(first)}`);
    assert.ok(Math.abs(v(second) - 1) < 0.08, `second ${v(second)}`);
  });

  it("naive interval is mean +/- 1.96*s/sqrt(n) (hand calculation)", () => {
    const [lo, hi] = naiveInterval([1, 2, 3, 4, 5]); // mean 3, s = sqrt(2.5), se = sqrt(0.5)
    const h = 1.959964 * Math.sqrt(0.5);
    assert.ok(Math.abs(lo - (3 - h)) < 1e-9 && Math.abs(hi - (3 + h)) < 1e-9);
  });

  it("independent data: naive coverage is close to the nominal 95%", () => {
    const c = empiricalCoverage(0, opts);
    assert.ok(c.naive > 0.92 && c.naive < 0.98, `naive ${c.naive}`);
  });

  it("correlated data: naive coverage falls clearly below nominal, and the block bootstrap helps but stays below 95%", () => {
    const c = empiricalCoverage(0.8, opts);
    // Known-variance Gaussian benchmark (z = 1.96 with the true sd of the mean) is about 49% for n=120, phi=0.8. The studentized
    // naive interval estimates the variance from the same dependent data, so its empirical coverage is a separate quantity.
    assert.ok(c.naive < 0.8, `naive ${c.naive}`);
    assert.ok(c.blockBootstrap > c.naive, `boot ${c.blockBootstrap} vs naive ${c.naive}`);
    assert.ok(c.blockBootstrap < 0.95, `boot ${c.blockBootstrap}`);
  });
});

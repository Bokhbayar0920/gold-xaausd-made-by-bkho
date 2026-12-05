// Phase 07.1 tests: synthetic fixtures only. Descriptive statistics, no signals.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Candle } from "../lib/types.ts";
import { describeMarket, MAX_ABS_TIME, MAX_PERIOD, MIN_PERIOD, MIN_RETURNS, rangeOverClose } from "../research/src/market-stats.mts";
import { createReplay } from "../research/src/replay.mts";
import type { Series } from "../research/src/feed.mts";

const P = 3600;
const T0 = 1000 * P;
const bar = (i: number, close: number, skip = 0): Candle => ({ time: T0 + (i + skip) * P, open: close, high: close * 1.001, low: close * 0.999, close });
/** Closes from log returns, optionally leaving out bars `gapAt` (missing time steps). */
function fromReturns(rs: number[], gapAt: Record<number, number> = {}): Candle[] {
  let c = 100;
  let skip = 0;
  const out = [bar(0, c)];
  rs.forEach((r, k) => {
    c *= Math.exp(r);
    skip += gapAt[k + 1] ?? 0;
    out.push(bar(k + 1, c, skip));
  });
  return out;
}
const alt = (n: number, a = 0.01) => Array.from({ length: n }, (_, i) => (i % 2 ? -a : a));

describe("market statistics", () => {
  it("log returns by hand: 100 -> 110 -> 121", () => {
    const s = describeMarket([bar(0, 100), bar(1, 110), bar(2, 121)], P);
    assert.equal(s.returnsUsed, 2);
    assert.equal(s.distribution.status, "insufficient"); // 2 < MIN_RETURNS, reported explicitly
    assert.equal(s.volatility.status, "insufficient");
  });

  it("distribution and volatility of a known alternating series", () => {
    const s = describeMarket(fromReturns(alt(60)), P);
    assert.equal(s.returnsUsed, 60);
    assert.ok(s.distribution.status === "ok" && s.volatility.status === "ok");
    if (s.distribution.status === "ok" && s.volatility.status === "ok") {
      assert.ok(Math.abs(s.distribution.mean) < 1e-12);
      assert.ok(Math.abs(s.distribution.sd - 0.01 * Math.sqrt(60 / 59)) < 1e-9);
      assert.ok(Math.abs(s.distribution.excessKurtosis + 2) < 1e-9); // two-point distribution
      assert.ok(Math.abs(s.distribution.quantiles.min + 0.01) < 1e-12 && Math.abs(s.distribution.quantiles.max - 0.01) < 1e-12);
      assert.ok(Math.abs(s.volatility.meanAbsLogReturn - 0.01) < 1e-12);
      assert.ok(Math.abs(s.volatility.meanRangeOverClose - 0.002) < 1e-4);
    }
  });

  it("autocorrelation: alternating returns give lag-1 -1, lag-2 +1; constant |r| is reported as zero variance", () => {
    const s = describeMarket(fromReturns(alt(80)), P, [1, 2]);
    assert.ok(Math.abs((s.autocorrelation[1].returns as number) + 1) < 1e-9);
    assert.ok(Math.abs((s.autocorrelation[2].returns as number) - 1) < 1e-9);
    assert.deepEqual(s.autocorrelation[1].absReturns, { status: "insufficient", reason: "zero variance" });
  });

  it("absolute-return autocorrelation detects volatility clustering in a fixture", () => {
    const sizes = Array.from({ length: 120 }, (_, i) => (Math.floor(i / 10) % 2 ? 0.02 : 0.002)); // calm/stormy blocks
    const rs = sizes.map((a, i) => (i % 3 ? a : -a));
    const s = describeMarket(fromReturns(rs), P, [1]);
    assert.ok((s.autocorrelation[1].absReturns as number) > 0.5);
  });

  it("gaps: returns across a missing interval are excluded and the gap is counted", () => {
    const s = describeMarket(fromReturns(alt(60), { 20: 3, 40: 1 }), P, [1]); // 3 bars missing before bar 20, 1 before bar 40
    assert.equal(s.gaps.gaps, 2);
    assert.equal(s.gaps.missingBars, 4);
    assert.equal(s.gaps.largestGapBars, 3);
    assert.equal(s.gaps.contiguousRuns, 3);
    assert.equal(s.returnsUsed, 60 - 2);
    assert.equal(s.autocorrelation[1].pairs, 58 - 3); // each break removes one adjacent pair
  });

  it("too little data is explicit, not guessed", () => {
    const s = describeMarket(fromReturns(alt(MIN_RETURNS - 2)), P);
    assert.equal(s.distribution.status, "insufficient");
    assert.equal(s.autocorrelation[1].returns && typeof s.autocorrelation[1].returns, "object");
    assert.equal(describeMarket([], P).returnsUsed, 0);
    assert.equal(describeMarket([bar(0, 100)], P).gaps.contiguousRuns, 1);
  });

  it("invalid and out-of-order bars are never used", () => {
    const c = fromReturns(alt(50));
    const dirty = [...c.slice(0, 10), { ...c[10], close: NaN }, ...c.slice(11), c[5]]; // NaN bar and a stale duplicate at the end
    const s = describeMarket(dirty, P);
    assert.equal(s.gaps.invalidBars, 1);
    assert.equal(s.gaps.outOfOrderBars, 1);
    assert.equal(s.gaps.gaps, 1);
    assert.equal(s.gaps.missingBars, 1);
    assert.equal(s.returnsUsed, 50 - 2);
  });

  it("works on replay output and sees only the development period", () => {
    const candles = fromReturns(alt(100));
    const series: Series = { tf: "1H", candles, spreadUsd: candles.map(() => 0.3), offsetHours: candles.map(() => 2) };
    const r = createReplay(series, T0 + 51 * P); // bars 0..50 closed by the cut
    while (r.step());
    const s = describeMarket(r.seen(), P);
    assert.equal(s.gaps.bars, 51);
    assert.equal(s.returnsUsed, 50);
  });

  it("rejects non-finite and non-positive periods", () => {
    for (const p of [0, -P, NaN, Infinity, -Infinity]) assert.throws(() => describeMarket([], p));
  });

  it("non-finite timestamps are invalid bars that break the chain", () => {
    const c = fromReturns(alt(40));
    for (const t of [NaN, Infinity, -Infinity]) {
      const s = describeMarket([...c.slice(0, 20), { ...c[20], time: t }, ...c.slice(21)], P);
      assert.equal(s.gaps.invalidBars, 1);
      assert.equal(s.gaps.gaps, 1);
      assert.equal(s.returnsUsed, 38);
    }
  });

  // 68 contiguous bars -> 67 returns -> 66 lag-1 pairs. One return of +0.01, 66 of 0.
  const spike = () => fromReturns(Array.from({ length: 67 }, (_, i) => (i === 30 ? 0.01 : 0)));

  it("hand-calculated skewness and 66 lag-1 pairs", () => {
    const s = describeMarket(spike(), P, [1]);
    assert.equal(s.returnsUsed, 67);
    assert.equal(s.autocorrelation[1].pairs, 66);
    assert.ok(s.distribution.status === "ok");
    if (s.distribution.status === "ok") {
      // two-point distribution, p = 1/67: skew = (1-2p)/sqrt(p(1-p)) = 65/sqrt(66); excess kurtosis = (1-6p(1-p))/(p(1-p))
      const p = 1 / 67;
      assert.ok(Math.abs(s.distribution.skew - 65 / Math.sqrt(66)) < 1e-6);
      assert.ok(Math.abs(s.distribution.excessKurtosis - (1 - 6 * p * (1 - p)) / (p * (1 - p))) < 1e-3);
    }
  });

  it("an invalid bar sharing the next timestamp breaks autocorrelation continuity", () => {
    const c = spike();
    const s = describeMarket([...c.slice(0, 34), { ...c[34], close: NaN }, ...c.slice(34)], P, [1]);
    assert.equal(s.gaps.invalidBars, 1);
    assert.equal(s.gaps.gaps, 0);
    assert.equal(s.gaps.contiguousRuns, 2);
    assert.equal(s.returnsUsed, 66);
    assert.equal(s.autocorrelation[1].pairs, 64); // 32 + 32, none across the break
  });

  it("duplicate and out-of-order bars break continuity", () => {
    const c = spike();
    const s = describeMarket([...c.slice(0, 34), c[33], c[20], ...c.slice(34)], P, [1]);
    assert.equal(s.gaps.outOfOrderBars, 2);
    assert.equal(s.gaps.contiguousRuns, 2);
    assert.equal(s.returnsUsed, 66);
    assert.equal(s.autocorrelation[1].pairs, 64);
  });

  it("extreme finite prices do not overflow or underflow", () => {
    const ext = (i: number, close: number): Candle => ({ time: T0 + i * P, open: close, high: close * 1.001, low: close * 0.999, close });
    const c = Array.from({ length: 41 }, (_, i) => ext(i, i % 2 ? 1e300 : 1e-300));
    const s = describeMarket(c, P, [1]);
    assert.equal(s.returnsUsed, 40);
    assert.ok(s.distribution.status === "ok" && s.volatility.status === "ok");
    if (s.distribution.status === "ok" && s.volatility.status === "ok") {
      assert.ok(Math.abs(s.distribution.quantiles.max - 600 * Math.LN10) < 1e-6);
      assert.ok(Number.isFinite(s.distribution.sd) && Number.isFinite(s.distribution.skew));
      assert.ok(Math.abs(s.volatility.meanRangeOverClose - 0.002) < 1e-4);
    }
    assert.ok(Math.abs((s.autocorrelation[1].returns as number) + 1) < 1e-9);
    // a bar whose range ratio is not representable is invalid, never NaN/Infinity
    const bad: Candle = { time: T0, open: 1e-300, high: 1e308, low: 1e-300, close: 1e-300 };
    assert.equal(describeMarket([bad], P).gaps.invalidBars, 1);
  });

  it("range ratio is stable when high = close = 1e300 and low = 1e-300", () => {
    const c: Candle[] = Array.from({ length: 41 }, (_, i) => ({ time: T0 + i * P, open: 1e300, high: 1e300, low: 1e-300, close: 1e300 }));
    const s = describeMarket(c, P);
    assert.equal(s.gaps.invalidBars, 0);
    assert.ok(s.volatility.status === "ok");
    if (s.volatility.status === "ok") assert.ok(Math.abs(s.volatility.meanRangeOverClose - 1) < 1e-9);
  });

  it("averaging finite range ratios near the double limit does not overflow", () => {
    const c: Candle[] = Array.from({ length: 41 }, (_, i) => {
      const close = i % 2 ? 2 : 1;
      return { time: T0 + i * P, open: close, high: 1e307, low: 1, close };
    });
    const s = describeMarket(c, P);
    assert.equal(s.gaps.invalidBars, 0);
    assert.ok(s.volatility.status === "ok" && s.distribution.status === "ok");
    if (s.volatility.status === "ok") {
      const expected = ((21 * 1 + 20 * 0.5) / 41) * 1e307; // the naive sum, 3.1e308, would overflow
      assert.ok(Number.isFinite(s.volatility.meanRangeOverClose));
      assert.ok(Math.abs(s.volatility.meanRangeOverClose / expected - 1) < 1e-9);
    }
  });

  it("zero and negligible variance are explicit, never valid moments", () => {
    for (const rs of [Array(60).fill(0), Array(60).fill(0.01)]) {
      const s = describeMarket(fromReturns(rs), P, [1]);
      assert.equal(s.distribution.status, "insufficient");
      assert.deepEqual(s.autocorrelation[1].returns, { status: "insufficient", reason: "zero variance" });
      assert.ok(s.volatility.status === "ok" && s.volatility.sdLogReturn === 0);
    }
  });
});

describe("rangeOverClose helper", () => {
  it("representable huge ratio: high 1e308, low 9e307, close 0.1 is about 1e308", () => {
    // not a strict OHLC candle (close below low); exercises the arithmetic helper only
    const r = rangeOverClose({ time: T0, open: 0.1, high: 1e308, low: 9e307, close: 0.1 });
    assert.ok(Number.isFinite(r) && Math.abs(r / 1e308 - 1) < 1e-9);
  });

  it("a genuinely overflowing ratio is rejected as an invalid bar, never NaN/Infinity", () => {
    const c: Candle = { time: T0, open: 1e-10, high: 1e308, low: 1e-10, close: 1e-10 };
    assert.equal(rangeOverClose(c), Infinity);
    assert.equal(describeMarket([c], P).gaps.invalidBars, 1);
  });

  it("the earlier 1e300 / 1e-300 case still gives about 1", () => {
    assert.ok(Math.abs(rangeOverClose({ time: T0, open: 1e300, high: 1e300, low: 1e-300, close: 1e300 }) - 1) < 1e-12);
  });
});

describe("numeric input/output contract", () => {
  const ok = (i: number, extra: Partial<Candle> = {}): Candle => ({ time: T0 + i * P, open: 100, high: 101, low: 99, close: 100, ...extra });

  it("enforces OHLC geometry: low <= open/close <= high", () => {
    const bad: Partial<Candle>[] = [{ open: 98 }, { open: 102 }, { close: 98 }, { close: 102 }, { high: 98 }, { low: 0 }, { low: -1 }, { open: Infinity, high: Infinity }];
    for (const b of bad) assert.equal(describeMarket([ok(0, b)], P).gaps.invalidBars, 1, JSON.stringify(b));
    assert.equal(describeMarket([ok(0), ok(1, { open: 99, close: 101 })], P).gaps.invalidBars, 0); // boundary values are valid
  });

  it("timestamp bounds: |time| <= MAX_ABS_TIME", () => {
    assert.equal(describeMarket([ok(0, { time: MAX_ABS_TIME })], P).gaps.invalidBars, 0);
    for (const t of [MAX_ABS_TIME * 2, -MAX_ABS_TIME * 2, Number.MAX_VALUE, -Number.MAX_VALUE, 1e300]) {
      assert.equal(describeMarket([ok(0, { time: t })], P).gaps.invalidBars, 1);
    }
  });

  it("period bounds are explicit; both edges are accepted, outside throws", () => {
    for (const p of [MIN_PERIOD, MAX_PERIOD]) assert.doesNotThrow(() => describeMarket([], p));
    for (const p of [MIN_PERIOD / 2, MAX_PERIOD * 2, 1e-300, Number.MAX_VALUE, 0, -1, NaN, Infinity]) assert.throws(() => describeMarket([], p));
  });

  it("extreme but allowed timestamp gaps do not overflow gap counters", () => {
    const s = describeMarket([ok(0, { time: -MAX_ABS_TIME }), ok(1, { time: MAX_ABS_TIME })], MIN_PERIOD);
    assert.equal(s.gaps.gaps, 1);
    assert.equal(s.gaps.missingBars, 2 * MAX_ABS_TIME - 1);
    assert.equal(s.gaps.largestGapBars, 2 * MAX_ABS_TIME - 1);
    assert.ok(Number.isSafeInteger(s.gaps.missingBars));
    // many gaps still sum to at most the total span
    const many = Array.from({ length: 200 }, (_, i) => ok(i, { time: -MAX_ABS_TIME + i * 1e10 }));
    assert.ok(Number.isSafeInteger(describeMarket(many, MIN_PERIOD).gaps.missingBars));
  });

  it("lags must be positive safe integers", () => {
    for (const l of [0, -1, 1.5, NaN, Infinity, 2 ** 53]) assert.throws(() => describeMarket([], P, [l]));
  });

  it("every reported number is finite whenever a status is ok", () => {
    const finite = (o: unknown): void => {
      if (typeof o === "number") assert.ok(Number.isFinite(o));
      else if (o && typeof o === "object") Object.values(o).forEach(finite);
    };
    const mk = (f: (i: number) => number) => Array.from({ length: 80 }, (_, i) => ({ time: T0 + i * P, open: f(i), high: f(i) * 1.001, low: f(i) * 0.999, close: f(i) }));
    const cases = [
      mk((i) => (i % 2 ? 1e300 : 1e-300)),
      mk((i) => (i % 2 ? 1.7e308 / 1.01 : 5e-324 * 1e10)),
      mk(() => 5e-324 * 1e12),
      mk((i) => 1e-200 * (1 + (i % 3) * 1e-12)),
      mk((i) => 100 + (i % 5)),
    ];
    for (const c of cases) finite(describeMarket(c, P, [1, 2, 3]));
  });
});

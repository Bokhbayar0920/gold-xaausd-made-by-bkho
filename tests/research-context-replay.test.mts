// Phase 08.3 tests: synthetic fixtures only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Candle } from "../lib/types.ts";
import { walkContext } from "../research/src/context-replay.mts";
import type { Observation } from "../research/src/market-context.mts";
import type { Series } from "../research/src/feed.mts";

const P = 3600;
const T0 = 1000 * P;
const candles: Candle[] = Array.from({ length: 200 }, (_, i) => {
  const c = 100 * Math.exp(0.01 * Math.sin(i / 3));
  return { time: T0 + i * P, open: c, high: c * 1.001, low: c * 0.999, close: c };
});
const series: Series = { tf: "1H", candles, spreadUsd: candles.map(() => 0.3), offsetHours: candles.map(() => 2) };
const cut = T0 + 150 * P; // bars 0..149 closed by the cut

describe("context replay", () => {
  it("snapshots only the development period, with technical stats and explicit missing categories", () => {
    const steps = walkContext(series, cut, { stride: 50, window: 100 });
    assert.deepEqual(steps.map((s) => s.now), [T0 + 50 * P, T0 + 100 * P, T0 + 150 * P]); // nothing past the cut
    const last = steps[2].context;
    const tech = Object.fromEntries(last.categories.technical.map((o) => [o.name, o]));
    assert.equal(tech["log-return-sd"].status, "available");
    assert.equal(tech["autocorrelation-lag1"].status, "available");
    for (const cat of ["fundamental", "sentiment", "intermarket"] as const) {
      assert.ok(last.categories[cat].length > 0 && last.categories[cat].every((o) => o.status === "missing"));
    }
    assert.deepEqual(last.conflicts, []); // technical statistics carry no direction
  });

  it("too little history gives explicit missing statistics, not guesses", () => {
    const first = walkContext(series, cut, { stride: 10, window: 100 })[0];
    assert.ok(first.context.categories.technical.some((o) => o.name === "log-return-sd" && o.status === "missing"));
  });

  it("statistics use only candles revealed so far", () => {
    const longer: Series = { ...series, candles: [...candles, ...Array.from({ length: 50 }, (_, i) => ({ time: T0 + (200 + i) * P, open: 1e6, high: 2e6, low: 5e5, close: 1e6 }))], spreadUsd: Array(250).fill(0.3), offsetHours: Array(250).fill(2) };
    const a = walkContext(series, cut, { stride: 50, window: 100 });
    const b = walkContext(longer, cut, { stride: 50, window: 100 });
    assert.deepEqual(a, b); // later (sealed-side) data cannot change any snapshot
  });

  it("external observations appear only once available", () => {
    const ev: Observation = { category: "fundamental", name: "economic-calendar", value: "event", status: "available", source: "synthetic", observedAt: T0 + 60 * P, availableAt: T0 + 60 * P, limitations: ["synthetic"] };
    const steps = walkContext(series, cut, { stride: 50, window: 100, external: [ev] });
    const status = (i: number) => steps[i].context.categories.fundamental.find((o) => o.name === "economic-calendar")?.status;
    assert.equal(status(0), "missing"); // now = T0+50P < availableAt
    assert.equal(status(1), "available");
  });

  it("rejects invalid window/stride", () => {
    for (const o of [{ window: 1 }, { stride: 0 }, { stride: 1.5 }]) assert.throws(() => walkContext(series, cut, o));
  });

  const h1 = (times: number[]): Series => {
    const cs: Candle[] = times.map((time) => ({ time, open: 100, high: 101, low: 99, close: 100 }));
    return { tf: "1H", candles: cs, spreadUsd: cs.map(() => 0.3), offsetHours: cs.map(() => 2) };
  };

  it("rejects non-finite cutoffs", () => {
    for (const c of [NaN, Infinity, -Infinity]) assert.throws(() => walkContext(series, c), /cutEpoch/);
  });

  it("rejects malformed or unordered candle times instead of sorting them", () => {
    assert.throws(() => walkContext(h1([0, 10800, 3600]), 7200, { stride: 1, window: 2 }), /strictly increasing/);
    assert.throws(() => walkContext(h1([0, 3600, 3600]), 7200, { stride: 1, window: 2 }), /strictly increasing/);
    assert.throws(() => walkContext(h1([0, NaN, 7200]), 7200, { stride: 1, window: 2 }), /finite/);
  });

  it("valid input at the exact cutoff boundary: snapshots stay <= cutoff and strictly increase", () => {
    const steps = walkContext(h1([0, 3600, 7200]), 7200, { stride: 1, window: 2 }); // bar 3600 closes exactly at the cut
    assert.deepEqual(steps.map((s) => s.now), [3600, 7200]);
    assert.ok(steps.every((s, i) => s.now <= 7200 && (i === 0 || s.now > steps[i - 1].now)));
  });
});

// Deep Research Engine: the indicator formulas (research/deep/indicators.mts). Parity against the live engine's own implementations
// (a test may import them; research code may not) and causality: a value at bar i never changes when later bars are added.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as live from "../lib/signal/indicators.ts";
import * as ta from "../lib/signal/setups/ta.ts";
import type { Candle } from "../lib/types.ts";
import * as ind from "../research/deep/indicators.mts";

/** Deterministic pseudo-random walk (LCG), so no dataset is needed. */
function walk(n: number, seed = 7): Candle[] {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
  const out: Candle[] = [];
  let price = 1500;
  for (let i = 0; i < n; i++) {
    const open = price;
    const close = open + rnd() * 6;
    out.push({ time: 1_600_000_000 + i * 3600, open, close, high: Math.max(open, close) + Math.abs(rnd()) * 2, low: Math.min(open, close) - Math.abs(rnd()) * 2 });
    price = close;
  }
  return out;
}
const near = (a: number[], b: number[], what: string) => {
  assert.equal(a.length, b.length, what);
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(a[i]) || Number.isNaN(b[i])) assert.ok(Number.isNaN(a[i]) && Number.isNaN(b[i]), `${what} NaN mismatch at ${i}: ${a[i]} vs ${b[i]}`);
    else assert.ok(Math.abs(a[i] - b[i]) < 1e-9, `${what} at ${i}: ${a[i]} vs ${b[i]}`);
  }
};

describe("parity with the live engine's indicators (fixtures)", () => {
  const c = walk(400);
  const closes = c.map((x) => x.close);
  it("EMA, RSI, MACD and ATR equal lib/signal/indicators.ts", () => {
    near(ind.ema(closes, 20), live.ema(closes, 20), "ema20");
    near(ind.ema(closes, 50), live.ema(closes, 50), "ema50");
    near(ind.rsi(closes, 14), live.rsi(closes, 14), "rsi14");
    const m = ind.macd(closes);
    const l = live.macd(closes);
    near(m.line, l.line, "macd line");
    near(m.signal, l.signal, "macd signal");
    near(m.hist, l.hist, "macd hist");
    near(ind.atr(c, 14), live.atr(c, 14), "atr14");
  });
  it("SMA equals lib/signal/setups/ta.ts; ADX, +DI, -DI equal its dmi (and its ATR equals ours)", () => {
    near(ind.sma(closes, 20), ta.sma(closes, 20), "sma20");
    const d = ind.dmi(c, 14);
    const t = ta.dmi(c, 14);
    near(d.adx, t.adx, "adx");
    near(d.plusDi, t.plusDi, "+di");
    near(d.minusDi, t.minusDi, "-di");
    near(ind.atr(c, 14), t.atr, "atr vs dmi.atr");
  });
  it("pivots follow the engine's fractal rule (span 2) and are confirmed span bars later", () => {
    const p = ind.pivots(c, 2);
    const t = live.swings(c, 2);
    assert.deepEqual(p.highs.map((x) => x.price), t.highs.map((x) => x.price));
    assert.deepEqual(p.lows.map((x) => x.price), t.lows.map((x) => x.price));
    for (const x of [...p.highs, ...p.lows]) assert.equal(x.confirmedAt, x.index + 2);
  });
});

describe("textbook values on hand-checkable inputs", () => {
  it("RSI of a strictly rising series is 100 and of a strictly falling one is 0", () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    assert.equal(ind.rsi(up, 14)[29], 100);
    assert.ok(Math.abs(ind.rsi(up.map((x) => -x), 14)[29]) < 1e-9);
  });
  it("ROC, stochastic %K and Bollinger %b on small cases", () => {
    assert.ok(Math.abs(ind.roc([100, 101, 102, 110], 3)[3] - 10) < 1e-12);
    const c: Candle[] = [1, 2, 3].map((x, i) => ({ time: i, open: x, high: x + 1, low: x - 1, close: x }));
    assert.equal(ind.stochasticK(c, 3)[2], 75); // close 3 within [0, 4]: (3-0)/(4-0)
    const b = ind.bollinger([1, 3], 2, 2); // mid 2, sd 1, bands 0..4
    assert.ok(Math.abs(b.pctB[1] - 0.75) < 1e-12 && Math.abs(b.upper[1] - 4) < 1e-12 && Math.abs(b.lower[1]) < 1e-12);
  });
});

describe("causality: appending bars never changes an earlier value", () => {
  const c = walk(300, 11);
  const closes = c.map((x) => x.close);
  const cut = 200;
  const series: Array<[string, (cs: Candle[], cl: number[]) => number[]]> = [
    ["sma", (_c, cl) => ind.sma(cl, 20)],
    ["ema", (_c, cl) => ind.ema(cl, 20)],
    ["rsi", (_c, cl) => ind.rsi(cl, 14)],
    ["macd", (_c, cl) => ind.macd(cl).hist],
    ["atr", (cs) => ind.atr(cs, 14)],
    ["adx", (cs) => ind.dmi(cs, 14).adx],
    ["bollinger %b", (_c, cl) => ind.bollinger(cl, 20, 2).pctB],
    ["roc", (_c, cl) => ind.roc(cl, 10)],
    ["stochastic", (cs) => ind.stochasticK(cs, 14)],
  ];
  for (const [name, fn] of series)
    it(name, () => {
      const full = fn(c, closes).slice(0, cut);
      const part = fn(c.slice(0, cut), closes.slice(0, cut));
      near(full, part, name);
    });
  it("pivots confirmed by bar `cut` are the same with or without later bars", () => {
    const full = ind.pivots(c, 2);
    const part = ind.pivots(c.slice(0, cut), 2);
    const known = (p: ind.Pivot[]) => p.filter((x) => x.confirmedAt < cut).map((x) => x.index);
    assert.deepEqual(known(full.highs), known(part.highs));
    assert.deepEqual(known(full.lows), known(part.lows));
  });
});

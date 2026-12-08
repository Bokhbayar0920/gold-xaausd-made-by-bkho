// The chart overlay data (SetupExplain, lib/signal/live/explain.ts): it must repackage what the engine
// measured without changing any level, in real prices, and stay Premium-only. Synthetic candles only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateCandles } from "../lib/candles.ts";
import { evaluateChart } from "../lib/signal/live/engine.ts";
import { biasPivots } from "../lib/signal/live/explain.ts";
import { toPreview } from "../lib/signal/redact.ts";
import type { FullSignal } from "../lib/market-api.ts";
import type { LiveSetup } from "../lib/signal/live/types.ts";
import type { Candle } from "../lib/types.ts";
import { bullishPullback, flatDays, flip, fromSteps, H, waves } from "./fixtures/live-fixtures.mts";

const TREND = waves(420, 8, 3, 5, 2.4);
const closeOf = (h1: Candle[]) => h1[h1.length - 1].time + H + 60;
const run = (h1: Candle[], day: Candle[]) => evaluateChart("1H", h1, aggregateCandles(h1, 4), closeOf(h1), 0.3, day);

function pullback(mirror: boolean): LiveSetup {
  const f = bullishPullback();
  return mirror ? evaluateChart("1H", flip(f.h1), flip(f.h4), f.now, 0.3, flip(f.d1)) : evaluateChart("1H", f.h1, f.h4, f.now, 0.3, f.d1);
}

const increasing = (t: number[]) => t.every((v, k) => k === 0 || v > t[k - 1]);

describe("live explain: overlay data", () => {
  for (const mirror of [false, true]) {
    const side = mirror ? "SELL" : "BUY";
    it(`${side} pullback: trigger bar, geometry and indicator lines are in real prices`, () => {
      const s = pullback(mirror);
      assert.equal(s.direction, side);
      const ex = s.explain!;
      assert.ok(ex, "explain missing on a trade");
      // The trigger mark is the trigger bar (the id carries its open time).
      assert.equal(String(ex.triggerTime), s.id!.split(":").pop());
      assert.ok(ex.marks.some((m) => m.kind === "trigger" && m.time === ex.triggerTime));
      // Pullback geometry: the leg runs base -> impulse -> pullback low, in time order, around the entry (real space).
      const leg = ex.shapes.find((x) => x.role === "pullback-leg")!;
      assert.equal(leg.points.length, 3);
      assert.ok(increasing(leg.points.map((p) => p.time)));
      for (const p of leg.points) assert.ok(p.price > 1000, `price ${p.price} is not in real (positive) space`);
      const [base, top, low] = leg.points;
      if (mirror) assert.ok(top.price < base.price && low.price > top.price, "a short's impulse runs down, its pullback back up");
      else assert.ok(top.price > base.price && low.price < top.price);
      assert.ok(ex.metrics.pullbackPct! >= 30 && ex.metrics.pullbackPct! <= 70);
      // EMA lines are real prices near the market; the ADX line is the 4H gate series.
      assert.ok(ex.ema20.length > 50 && ex.ema50.length > 50);
      assert.ok(ex.ema20.every((v) => v.value > 1000) && increasing(ex.ema20.map((v) => v.time)));
      assert.ok(ex.htfAdx.length > 50 && ex.htfAdx.every((v) => v.value >= 0 && v.value < 100));
      // The explanation adds nothing to the trade itself: same levels whether or not it is read.
      assert.equal(s.metrics, undefined);
      assert.ok(Math.abs(Math.abs(s.entry! - s.stopLoss!) - ex.metrics.risk) <= 0.02);
      assert.ok(ex.metrics.stopBuffer > 0 && ex.metrics.atr > 0);
    });

    it(`${side} pullback: the bias pivots reproduce the engine's structure reading`, () => {
      const s = pullback(mirror);
      const pivots = s.explain!.marks.filter((m) => m.kind === "pivot-high" || m.kind === "pivot-low");
      const hi = pivots.filter((m) => m.kind === "pivot-high").map((m) => m.tag);
      const lo = pivots.filter((m) => m.kind === "pivot-low").map((m) => m.tag);
      assert.equal(hi.length, 2);
      assert.equal(lo.length, 2);
      const up = hi[1] === "HH" && lo[1] === "HL";
      const down = hi[1] === "LH" && lo[1] === "LL";
      assert.equal(up ? "up" : down ? "down" : "none", s.mtfAlignment.htfStructure === "none" ? "none" : s.mtfAlignment.htfStructure);
    });
  }

  it("compression breakout draws the box edges; liquidity sweep draws the swept level and the extreme", () => {
    const comp = fromSteps([...TREND, 0.6, -0.5, 0.4, -0.6, 0.5, -0.4, 0.6, -0.5, 0.4, -0.3, 4.5]);
    const c = run(comp, flatDays(comp, 4));
    assert.equal(c.setupType, "compression-breakout");
    const roles = c.explain!.shapes.map((x) => x.role).sort();
    assert.deepEqual(roles, ["box-high", "box-low"]);
    const hi = c.explain!.shapes.find((x) => x.role === "box-high")!;
    const lo = c.explain!.shapes.find((x) => x.role === "box-low")!;
    assert.ok(hi.points[0].price > lo.points[0].price && hi.points[0].price === hi.points[1].price);
    assert.ok(c.explain!.metrics.boxAtr! > 0 && c.explain!.metrics.boxAtr! <= 2.5);

    const sw = fromSteps([...TREND, ...Array.from({ length: 28 }, (_, k) => (k % 2 ? 1 : -1)), -2.5, 3.5]);
    sw[sw.length - 2].low -= 1;
    const s = run(sw, flatDays(sw, 10));
    assert.equal(s.setupType, "liquidity-sweep");
    assert.deepEqual(s.explain!.shapes.map((x) => x.role), ["swept-level"]);
    const mark = s.explain!.marks.find((m) => m.kind === "sweep")!;
    const level = s.explain!.shapes[0].points[0].price;
    assert.ok(mark.price < level, "the sweep extreme lies beyond the swept level");
  });

  it("a waiting chart has no overlay data", () => {
    const f = bullishPullback();
    const s = evaluateChart("1H", f.h1.slice(-50), f.h4, f.now, 0.3, f.d1);
    assert.equal(s.direction, "WAIT");
    assert.equal(s.explain, undefined);
  });

  it("biasPivots uses the engine's 2-bar rule", () => {
    const b: Candle[] = [1, 2, 5, 2, 1, 2, 1, 0, 1, 2, 3].map((v, k) => ({ time: k, open: v, high: v + 0.5, low: v - 0.5, close: v }));
    const { highs, lows } = biasPivots(b, 0, b.length - 1);
    assert.deepEqual(highs.map((p) => p.i), [2]);
    assert.deepEqual(lows.map((p) => p.i), [7]);
  });

  it("the Free preview carries none of it", () => {
    const s = pullback(false);
    const full = { setups: { status: "wait", setup: null, active: [], pending: [], gates: [] }, live: { spread: 0.3, setups: [s] } } as unknown as FullSignal;
    const json = JSON.stringify(toPreview(full));
    assert.ok(!json.includes("explain") && !json.includes("ema20") && !json.includes("triggerTime") && !json.includes("pullbackPct") && !json.includes("shapes"));
    assert.ok(JSON.stringify(full).includes("explain"), "Premium keeps it");
  });
});

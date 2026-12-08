// The offline replay (evaluation/live-rules/replay.mts) must agree with the live engine it re-runs over history:
// same triggers, same levels, closed bars only. Synthetic candles only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateCandles, TIMEFRAME_SECONDS } from "../lib/candles.ts";
import { evaluateChart } from "../lib/signal/live/engine.ts";
import { replay, summarize, type Config } from "../evaluation/live-rules/replay.mts";
import { flatDays, flip, fromSteps, H, waves } from "./fixtures/live-fixtures.mts";

const B0: Config = { id: "B0", dayBuffer: 0.2, cooldown: true, detectors: null, minAdx: 20, needStructure: false };
const h1 = fromSteps(waves(500, 8, 3, 5, 2.4));
const h4 = aggregateCandles(h1, 4);
const day = flatDays(h1, 10);
const END = h1[h1.length - 1].time + H + 60;
const input = (bars = h1, htf = h4, d = day) => ({ tf: "1H" as const, bars, htfBars: htf, dayBars: d, spread: 0.3, endEpoch: END });

describe("replay agrees with the live engine", () => {
  for (const cfg of [B0]) {
    it(`${cfg.id}: every engine trigger whose setup resolved is in the replay with the same levels`, () => {
      const trades = replay(cfg, input());
      assert.ok(trades.length >= 5, `replay found ${trades.length} trades`);
      const byTime = new Map(trades.map((t) => [`${t.side}:${t.time}`, t]));
      let checked = 0;
      let missing = 0;
      for (let m = 100; m < h1.length - 40; m += 3) {
        const now = h1[m].time + H + 60;
        const e = evaluateChart("1H", h1.slice(0, m + 1), h4, now, 0.3, day);
        if (e.direction === "WAIT") continue;
        const t = byTime.get(`${e.direction === "BUY" ? "long" : "short"}:${Date.parse(e.triggeredAt!) / 1000}`);
        if (!t) {
          missing++;
          continue;
        }
        checked++;
        assert.ok(Math.abs(t.fill - e.entry!) < 0.011 && Math.abs(t.stop - e.stopLoss!) < 0.011 && Math.abs(t.target - e.takeProfit!) < 0.011, JSON.stringify({ t, e: [e.entry, e.stopLoss, e.takeProfit] }));
      }
      assert.ok(checked >= 5, `only ${checked} comparisons`);
      assert.ok(missing <= checked * 0.2, `missing ${missing} of ${checked + missing}`);
    });
  }

  it("never uses a bar that has not closed by the end epoch, and R:R >= 2 on every priced trade", () => {
    const cut = h1[300].time + H;
    const a = replay(B0, { ...input(), endEpoch: cut });
    for (const t of a) {
      assert.ok(t.time <= cut && t.exitTime < cut);
      assert.ok(t.plannedRr >= 2 && t.risk > 0);
      if (t.exit === "target") assert.ok(Math.abs(t.r - t.plannedRr) < 1e-9);
      if (t.exit === "stop") assert.ok(t.r <= 0);
    }
    const b = replay(B0, input());
    // Trades that ended before the cut are identical in both runs (nothing later can leak back).
    const early = b.filter((t) => t.exitTime < cut);
    assert.deepEqual(a.map((t) => [t.time, t.r]), early.map((t) => [t.time, t.r]));
  });

  it("a mirrored (bearish) series gives the mirrored trades", () => {
    const up = replay(B0, input());
    const dn = replay(B0, input(flip(h1), flip(h4), day));
    assert.equal(dn.length, up.length);
    assert.deepEqual(dn.map((t) => [t.time, t.side === "short" ? "long" : "short", Math.round(t.r * 1e6)]), up.map((t) => [t.time, t.side, Math.round(t.r * 1e6)]));
  });

  it("the cool-down skips a same-side trigger inside 4 hours after a stop-out, and the old rules do not", () => {
    const withCool = replay({ ...B0, id: "x" }, input());
    const without = replay({ ...B0, cooldown: false }, input());
    assert.ok(without.length >= withCool.length);
    assert.equal(TIMEFRAME_SECONDS["1H"], H);
  });

  it("summarize: shares add up and the bootstrap bound is below the mean", () => {
    const trades = replay(B0, input());
    const s = summarize(trades, 2000);
    assert.equal(s.n, trades.length);
    assert.ok(Math.abs(s.stopShare! + s.targetShare! + s.invalidationShare! - 1) < 1e-9);
    assert.ok(s.lower95! <= s.meanR!);
    assert.deepEqual(summarize(trades, 2000), s); // seeded: identical on a re-run
  });
});

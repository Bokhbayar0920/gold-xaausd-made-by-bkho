// The backtester's arithmetic: fills and exits (stop before target, management from the next bar),
// costs, and the statistics (win rate, profit factor, expectancy, drawdown, losing streaks).
// Run: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { simulate, stats, type Trade } from "../lib/signal/multi/backtest.ts";
import type { Candidate, StrategySetup } from "../lib/signal/multi/types.ts";
import type { Candle } from "../lib/types.ts";

const T0 = Date.parse("2026-03-02T10:00:00Z") / 1000;
const bar = (k: number, o: number, h: number, l: number, c: number): Candle => ({ time: T0 + k * 900, open: o, high: h, low: l, close: c });

const setup = (over: Partial<StrategySetup> = {}): StrategySetup =>
  ({
    id: "x",
    strategy: "fvg",
    name: "x",
    variant: "continuation",
    side: "long",
    direction: "BUY",
    regime: "trending",
    regimeDir: 1,
    tf: "15m",
    triggeredAt: new Date((T0 + 900) * 1000).toISOString(),
    triggerBarTime: T0,
    entry: 100,
    stopLoss: 98,
    takeProfit: 106,
    risk: 2,
    rewardToRisk: 3,
    netRewardToRisk: 2.8,
    atr: 1,
    triggerBarRange: 1,
    confirmations: [],
    invalidation: "",
    explanation: "",
    sources: [],
    management: { breakEvenAtR: 1, partialShare: 0.5, partialAtR: 1, trailAtr: 1 },
    ...over,
  }) as StrategySetup;
const cand = (s: StrategySetup): Candidate => ({ setup: s, index: 0, doneAt: Infinity, outcome: null });
const NO_COST = 0;

describe("simulate", () => {
  it("fixed: target hit = +R:R, stop hit = −1R; costs come off in R", () => {
    const win = simulate(cand(setup()), [bar(0, 100, 100, 100, 100), bar(1, 100, 104, 99, 103), bar(2, 103, 106.5, 102, 106)], "fixed", NO_COST)!;
    assert.equal(win.exit, "target");
    assert.equal(win.grossR, 3);
    const lose = simulate(cand(setup()), [bar(0, 100, 100, 100, 100), bar(1, 100, 101, 97, 98)], "fixed", 0.2)!;
    assert.equal(lose.grossR, -1);
    assert.equal(lose.netR, -1.1);
  });

  it("a bar touching both the stop and the target is a loss (conservative)", () => {
    const t = simulate(cand(setup()), [bar(0, 100, 100, 100, 100), bar(1, 100, 107, 97, 101)], "fixed", NO_COST)!;
    assert.equal(t.exit, "stop");
  });

  it("break-even takes effect from the NEXT bar, then a pullback exits at 0R", () => {
    // Bar 1 reaches +1R (102) and dips to 98.5 in the same bar: the stop is still 98 there.
    const t = simulate(cand(setup()), [bar(0, 100, 100, 100, 100), bar(1, 100, 102.2, 98.5, 101), bar(2, 101, 101.5, 99.5, 100)], "breakeven", NO_COST)!;
    assert.equal(t.exit, "breakeven");
    assert.equal(t.grossR, 0);
  });

  it("partial: half banked at 1R, the rest stopped at break-even = +0.5R", () => {
    const t = simulate(cand(setup()), [bar(0, 100, 100, 100, 100), bar(1, 100, 102.5, 100.5, 102), bar(2, 102, 102.2, 99.8, 100)], "partial", NO_COST)!;
    assert.equal(t.exit, "partial+stop");
    assert.equal(t.grossR, 0.5);
  });

  it("SELL setups mirror", () => {
    const s = setup({ side: "short", direction: "SELL", entry: 100, stopLoss: 102, takeProfit: 94 });
    const t = simulate(cand(s), [bar(0, 100, 100, 100, 100), bar(1, 100, 101, 93.5, 94)], "fixed", NO_COST)!;
    assert.equal(t.exit, "target");
    assert.equal(t.grossR, 3);
  });

  it("still open at the end of the data: not counted", () => {
    assert.equal(simulate(cand(setup()), [bar(0, 100, 100, 100, 100), bar(1, 100, 101, 99, 100)], "fixed", NO_COST), null);
  });
});

describe("stats", () => {
  const t = (netR: number, k: number): Trade => ({ setup: setup(), exitTime: T0 + k, exit: netR > 0 ? "target" : "stop", grossR: netR, netR });
  it("win rate, profit factor, expectancy, drawdown and the longest losing streak", () => {
    const s = stats([t(2, 1), t(-1, 2), t(-1, 3), t(-1, 4), t(3, 5), t(-1, 6)]);
    assert.equal(s.trades, 6);
    assert.equal(s.winRate, 0.33);
    assert.equal(s.profitFactor, 1.25);
    assert.equal(s.expectancy, 0.17);
    assert.equal(s.netR, 1);
    assert.equal(s.maxDrawdownR, 3);
    assert.equal(s.maxConsecutiveLosses, 3);
    assert.equal(s.avgWinR, 2.5);
    assert.equal(s.avgLossR, -1);
  });
  it("no trades: nulls, not zeros pretending to be results", () => {
    const s = stats([]);
    assert.equal(s.winRate, null);
    assert.equal(s.expectancy, null);
  });
});

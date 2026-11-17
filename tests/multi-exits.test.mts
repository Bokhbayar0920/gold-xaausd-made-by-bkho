// Exit management (lib/signal/multi/exits.ts) and the optimization filters (validate.ts, filters.ts):
//   - break-even / profit lock / trailing only after a real favorable move, always net of costs;
//   - an early profit exit needs real net profit AND an exhaustion sign (a tick above entry never triggers);
//   - execution: stop before target inside a minute, a gap through the stop fills at the open, a market
//     exit decided at a bar close fills at the NEXT minute's open (never at the decision bar's price);
//   - time exits;
//   - the Asian-session block (trend / breakout only) and the daily-trend alignment, causal.
// Run: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COSTS, EXIT_CONFIG, EXIT_PROFILES, FIXED_EXITS, OPTIMIZATION } from "../lib/signal/multi/config.ts";
import { buildContext } from "../lib/signal/multi/context.ts";
import { initialState, manageAtClose, manageTrade, type MinuteSeries } from "../lib/signal/multi/exits.ts";
import { dailyDirAt } from "../lib/signal/multi/filters.ts";
import { prepareCharts } from "../lib/signal/multi/evaluate.ts";
import { regimeSeries } from "../lib/signal/multi/regime.ts";
import type { StrategySetup } from "../lib/signal/multi/types.ts";
import { validateSetup } from "../lib/signal/multi/validate.ts";
import type { Candle } from "../lib/types.ts";

const T0 = Date.parse("2026-03-02T10:00:00Z") / 1000;
const P = 900;
const bar = (k: number, o: number, h: number, l: number, c: number): Candle => ({ time: T0 + k * P, open: o, high: h, low: l, close: c });

/** 60 quiet bars around 100, then the given bars; the setup triggers on bar 59 (entry 100, stop 98, target 106). */
function scenario(after: [number, number, number, number][]) {
  const bars: Candle[] = [];
  for (let k = 0; k < 60; k++) bars.push(bar(k, 100, 100.4, 99.6, 100));
  after.forEach((b, j) => bars.push(bar(60 + j, ...b)));
  const setup = {
    id: "x",
    strategy: "fvg",
    name: "x",
    variant: "continuation",
    side: "long",
    direction: "BUY",
    regime: "trending",
    regimeDir: 1,
    tf: "15m",
    triggeredAt: new Date((T0 + 60 * P) * 1000).toISOString(),
    triggerBarTime: T0 + 59 * P,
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
    management: { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null },
  } as StrategySetup;
  const x = buildContext(bars, "long");
  const regime = regimeSeries(x, bars.length);
  return { bars, setup, inp: { setup, x, regime, index: 59, bars, period: P, closed: bars.length } };
}

describe("exit management", () => {
  it("break-even only after a +1R move (gross best), and then at entry + costs (net zero), never below the initial stop", () => {
    const small = scenario([[100, 100.9, 99.8, 100.5]]); // +0.45R best
    const st = initialState(small.inp);
    manageAtClose(small.inp, st, 60, { ...FIXED_EXITS, breakEven: true });
    assert.equal(st.phase, "initial");
    assert.equal(st.stop, 98);
    const big = scenario([[100, 102.2, 99.8, 101.5]]); // +1.1R best
    const st2 = initialState(big.inp);
    manageAtClose(big.inp, st2, 60, { ...FIXED_EXITS, breakEven: true });
    assert.equal(st2.phase, "breakeven");
    assert.ok(Math.abs(st2.stop - (100 + COSTS.commission + COSTS.slippage)) < 1e-9);
  });

  it("an early profit exit needs ≥ the minimum net R AND an exhaustion sign: a rejection just above entry is not enough", () => {
    // A rejection candle (long upper wick, close low) while the close is barely above entry.
    const tiny = scenario([[100, 101.8, 100, 100.3]]);
    assert.equal(manageAtClose(tiny.inp, initialState(tiny.inp), 60, { ...FIXED_EXITS, earlyProfit: true }).exit, null);
    // The same shape with +0.6R net at the close.
    const real = scenario([[100, 101.5, 100, 101], [101, 104.2, 101, 101.6]]);
    const st = initialState(real.inp);
    manageAtClose(real.inp, st, 60, { ...FIXED_EXITS, earlyProfit: true });
    const d = manageAtClose(real.inp, st, 61, { ...FIXED_EXITS, earlyProfit: true });
    assert.ok((101.6 - 100 - COSTS.commission - COSTS.slippage) / 2 >= EXIT_CONFIG.earlyMinNetR);
    assert.equal(d.exit, "early-profit");
  });

  it("execution: a market exit decided at a bar close fills at the NEXT minute's open; the stop beats the target inside one minute; gaps fill at the open", () => {
    const sc = scenario([
      [100, 101.5, 100, 101],
      [101, 104.2, 101, 101.6], // early-profit decided at this bar's close
      [101.6, 102, 101, 101.8],
    ]);
    const start = T0 + 60 * P;
    const mins: MinuteSeries = { time: [], open: [], high: [], low: [] };
    const add = (t: number, o: number, h: number, l: number) => {
      mins.time.push(t);
      mins.open.push(o);
      mins.high.push(h);
      mins.low.push(l);
    };
    add(start, 100, 101.5, 100); // bar 60
    add(start + P, 101, 104.2, 101); // bar 61 (decision at its close)
    add(start + 2 * P, 101.2, 102, 101); // first minute of bar 62: the fill
    const r = manageTrade(sc.inp, { ...FIXED_EXITS, earlyProfit: true }, mins);
    assert.equal(r.exit, "early-profit");
    assert.equal(r.price, 101.2, "next minute's open, not the decision bar's close (101.6)");
    assert.equal(r.time, start + 2 * P);

    const both = scenario([[100, 107, 97, 100]]);
    const m2: MinuteSeries = { time: [start], open: [100], high: [107], low: [97] };
    assert.equal(manageTrade(both.inp, FIXED_EXITS, m2).exit, "stop");

    const gap = scenario([[97, 97.5, 96, 97]]);
    const m3: MinuteSeries = { time: [start], open: [97], high: [97.5], low: [96] };
    const g = manageTrade(gap.inp, FIXED_EXITS, m3);
    assert.equal(g.price, 97, "a gap through the stop fills at the open (worse than the stop)");
  });

  it("time exit: after the soft limit only if net positive; after the hard limit regardless", () => {
    const flat = Array.from({ length: EXIT_CONFIG.maxBars.trend.hard + 2 }, () => [100, 100.3, 99.7, 100] as [number, number, number, number]);
    const r = manageTrade(scenario(flat).inp, { ...FIXED_EXITS, time: true });
    assert.equal(r.exit, "time");
    assert.ok(r.state.bars >= EXIT_CONFIG.maxBars.trend.hard, "flat (net negative after costs): only the hard limit closes it");
  });

  it("the fixed profile never moves the stop and never exits early (the original engine's exits)", () => {
    const sc = scenario([[100, 103, 99.9, 102.9], [102.9, 103.1, 101, 101.2]]);
    const r = manageTrade(sc.inp, EXIT_PROFILES.fixed);
    assert.equal(r.exit, null);
    assert.equal(r.state.stop, 98);
  });
});

describe("optimization filters", () => {
  const base = {
    id: "x",
    strategy: "fvg",
    name: "x",
    variant: "continuation",
    side: "long",
    direction: "BUY",
    regime: "trending",
    regimeDir: 1,
    tf: "15m",
    entry: 4000,
    stopLoss: 3995,
    takeProfit: 4013,
    risk: 5,
    rewardToRisk: 2.6,
    netRewardToRisk: 2.4,
    atr: 3,
    triggerBarRange: 3,
    confirmations: [],
    invalidation: "",
    explanation: "",
    sources: [],
    management: { breakEvenAtR: 1, partialShare: null, partialAtR: null, trailAtr: null },
  };
  const at = (iso: string, over: Partial<StrategySetup> = {}) => {
    const t = Date.parse(iso) / 1000;
    return { ...base, triggerBarTime: t, triggeredAt: new Date((t + 900) * 1000).toISOString(), ...over } as StrategySetup;
  };

  it("Asian session: trend / continuation signals are blocked, range reversals are not", () => {
    assert.ok(OPTIMIZATION.asiaTrendBlock);
    assert.ok(validateSetup(at("2026-03-03T03:00:00Z"), 0.3).some((r) => /Asian session/.test(r)));
    assert.ok(!validateSetup(at("2026-03-03T09:00:00Z"), 0.3).some((r) => /Asian session/.test(r)));
    assert.ok(!validateSetup(at("2026-03-03T03:00:00Z", { variant: "reversal", strategy: "mean-reversion", regime: "ranging", regimeDir: 0 }), 0.3).some((r) => /Asian session/.test(r)));
  });

  it("daily alignment: a trend BUY against a falling daily 50-EMA is rejected; with it, or unknown, it isn't", () => {
    assert.ok(validateSetup(at("2026-03-03T10:00:00Z", { dailyDir: -1 }), 0.3).some((r) => /daily trend/.test(r)));
    assert.ok(!validateSetup(at("2026-03-03T10:00:00Z", { dailyDir: 1 }), 0.3).some((r) => /daily trend/.test(r)));
    assert.ok(!validateSetup(at("2026-03-03T10:00:00Z"), 0.3).some((r) => /daily trend/.test(r)));
  });

  it("the daily direction only reads daily bars that had closed (no look-ahead)", () => {
    const days: Candle[] = [];
    const d0 = Date.parse("2026-01-01T00:00:00Z") / 1000;
    for (let k = 0; k < 120; k++) days.push({ time: d0 + k * 86400, open: 4000 + k, high: 4002 + k, low: 3998 + k, close: 4000 + k });
    // A crash on the last day: the direction BEFORE that day closes can't know it.
    for (let k = 120; k < 140; k++) days.push({ time: d0 + k * 86400, open: 4100 - (k - 120) * 30, high: 4102 - (k - 120) * 30, low: 4070 - (k - 120) * 30, close: 4070 - (k - 120) * 30 });
    const full = prepareCharts({ "1D": days }, d0 + 141 * 86400);
    const cut = prepareCharts({ "1D": days.slice(0, 121) }, d0 + 121 * 86400);
    const t = d0 + 120 * 86400 + 3600; // during day 120
    assert.equal(dailyDirAt(full, t), dailyDirAt(cut, t));
  });
});

describe("exit profile switch", () => {
  it("EXIT_PROFILE: default fixed; known profiles only", async () => {
    const { strategyFlags } = await import("../lib/server/strategy-flags.ts");
    assert.equal(strategyFlags({}).exitProfile, "fixed");
    assert.equal(strategyFlags({ EXIT_PROFILE: "quick-profit" }).exitProfile, "quick-profit");
    assert.equal(strategyFlags({ EXIT_PROFILE: "yolo" }).exitProfile, "fixed");
  });
});

// Unit tests for the five new strategy modules (lib/signal/multi), on hand-built candles:
// each rule fires when its conditions hold, stays silent when one is missing, mirrors exactly for
// SELL, and never signals twice from the same zone or level.
// Run: npm test
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { ASIAN_CONFIG, FVG_CONFIG, SWEEP_CONFIG } from "../lib/signal/multi/config.ts";
import { prepareCharts, scanModule } from "../lib/signal/multi/evaluate.ts";
import type { StrategyId } from "../lib/signal/multi/types.ts";
import type { Candle } from "../lib/types.ts";
import { Tape, flipBars } from "./fixtures/bars.mts";

const scan = (strategy: StrategyId, bars: Candle[], nowSec: number, tf: "15m" | "5m" | "1H" = "15m", extra: Record<string, Candle[]> = {}) => {
  const charts = prepareCharts({ [tf]: bars, ...extra }, nowSec);
  return scanModule(strategy, tf, charts, 0.3, 60);
};
const flip = (bars: Candle[]) => flipBars(bars);

const savedHtf = FVG_CONFIG.requireHtf;
afterEach(() => {
  FVG_CONFIG.requireHtf = savedHtf;
  SWEEP_CONFIG.confirmation = "close-back";
});

describe("Fair Value Gap", () => {
  const fvgTape = (retestClose = 4004.5) => {
    const t = new Tape().flat(80, 4000);
    t.add(4000, 4001, 3999, 4000.5); // bar j−2: high 4001
    t.add(4000.5, 4006.2, 4000.3, 4006); // displacement candle
    t.add(4006, 4008, 4003, 4007.5); // bar j: low 4003 > 4001 → gap (4001, 4003)
    t.add(4007.5, 4012, 4007, 4011); // impulse extreme 4012
    t.add(4011, 4011.5, 4006, 4006.5);
    t.add(4006.5, 4005, 4002.5, retestClose); // returns into the gap
    return t;
  };

  it("detects a bullish three-candle gap and triggers once on a held retest; levels as specified", () => {
    FVG_CONFIG.requireHtf = false;
    const t = fvgTape();
    const { candidates, zones } = scan("fvg", t.forming(), t.now);
    assert.equal(candidates.length, 1);
    const s = candidates[0].setup;
    assert.equal(s.direction, "BUY");
    assert.equal(s.zone?.low, 4001);
    assert.equal(s.zone?.high, 4003);
    assert.equal(s.entry, 4004.8); // close + spread
    assert.equal(s.takeProfit, 4012); // the impulse's extreme, not stretched
    assert.ok(s.stopLoss < 4001); // beyond the gap's bottom
    assert.ok(s.rewardToRisk < 2, "reported as is; the validator rejects it");
    assert.ok(!zones.some((z) => z.low === 4001 && z.high === 4003), "a used gap is no longer an open zone");
  });

  it("no trigger when the retest closes back below the gap (it didn't hold)", () => {
    FVG_CONFIG.requireHtf = false;
    const t = fvgTape(4000.6);
    assert.equal(scan("fvg", t.forming(), t.now).candidates.length, 0);
  });

  it("lifecycle: an untouched gap is listed as a zone; a deeper close invalidates it", () => {
    FVG_CONFIG.requireHtf = false;
    const t = new Tape().flat(80, 4000);
    t.add(4000, 4001, 3999, 4000.5).add(4000.5, 4006.2, 4000.3, 4006).add(4006, 4008, 4003, 4007.5).add(4007.5, 4012, 4007, 4011);
    const open = scan("fvg", t.forming(), t.now);
    assert.ok(open.zones.some((z) => z.kind === "fvg" && z.low === 4001 && z.high === 4003 && z.state === "untouched"));
    t.add(4011, 4011, 3996, 3996.5); // closes far below the gap
    const after = scan("fvg", t.forming(), t.now);
    assert.equal(after.candidates.length, 0);
    assert.ok(!after.zones.some((z) => z.low === 4001 && z.high === 4003));
  });

  it("rejects an insignificant gap (under 0.25 ATR)", () => {
    FVG_CONFIG.requireHtf = false;
    const t = new Tape().flat(80, 4000);
    t.add(4000, 4001, 3999, 4000.5).add(4000.5, 4006.2, 4000.3, 4006).add(4006, 4008, 4001.3, 4007.5).add(4007.5, 4012, 4007, 4011).add(4011, 4011.5, 4006, 4006.5).add(4006.5, 4004, 4001.2, 4003.5);
    assert.equal(scan("fvg", t.forming(), t.now).candidates.length, 0);
  });

  it("requires the higher timeframe when configured (no 1H data → no continuation setup)", () => {
    FVG_CONFIG.requireHtf = true;
    const t = fvgTape();
    assert.equal(scan("fvg", t.forming(), t.now).candidates.length, 0);
  });

  it("mirrors exactly: the same tape upside down is a SELL with reflected levels", () => {
    FVG_CONFIG.requireHtf = false;
    const t = fvgTape();
    const up = scan("fvg", t.forming(), t.now).candidates[0].setup;
    const down = scan("fvg", flip(t.forming()), t.now).candidates[0].setup;
    assert.equal(down.direction, "SELL");
    assert.equal(down.takeProfit, 8000 - up.takeProfit);
    assert.equal(down.zone?.low, 8000 - up.zone!.high);
    assert.equal(down.rewardToRisk, up.rewardToRisk);
  });
});

describe("Liquidity sweep", () => {
  /** A swing low at 3995 (and an equal one at 3995.15), then a sweep bar. */
  // The base is perfectly flat (no swing points of its own), so the only liquidity is what the test builds.
  const sweepTape = (sweep: [number, number, number, number]) => {
    const t = new Tape().flat(70, 4000, 2, 0);
    t.add(4000, 4001, 3995, 3999).add(3999, 4001, 3998, 4000).add(4000, 4001.5, 3998.5, 4001).add(4001, 4002, 3999, 4000);
    t.flat(6, 4000, 2, 0);
    t.add(4000, 4001, 3995.15, 3999.5).add(3999.5, 4001, 3998.4, 4000.4).add(4000.4, 4002.2, 3998.6, 4001.6).add(4001.6, 4002, 3999, 4000.2);
    t.flat(6, 4000, 2, 0);
    t.add(...sweep);
    return t;
  };

  it("an equal-lows level swept and closed back above triggers a BUY with the stop beyond the sweep", () => {
    const t = sweepTape([3999.8, 3999.9, 3993.5, 3999.4]);
    const { candidates } = scan("liquidity-sweep", t.forming(), t.now);
    assert.equal(candidates.length, 1);
    const s = candidates[0].setup;
    assert.equal(s.direction, "BUY");
    assert.match(s.confirmations[0].text, /2 equal lows/);
    assert.ok(s.stopLoss < 3993.5);
    assert.ok(s.takeProfit > s.entry);
  });

  it("no trigger when the bar closes below the level (a breakout, not a sweep)", () => {
    const t = sweepTape([3999.8, 3999.9, 3993.5, 3994]);
    assert.equal(scan("liquidity-sweep", t.forming(), t.now).candidates.length, 0);
  });

  it("no trigger when the poke is too deep (beyond 1.5 ATR it's a breakout)", () => {
    const t = sweepTape([3999.8, 3999.9, 3985, 3999.4]);
    assert.equal(scan("liquidity-sweep", t.forming(), t.now).candidates.length, 0);
  });

  it("a swept level is consumed: a second sweep of it doesn't signal again", () => {
    const t = sweepTape([3999.8, 3999.9, 3993.5, 3999.4]);
    // Pokes below the old 3995 level again, but not below the first sweep's own low (3993.5).
    t.flat(5, 4000, 2, 0).add(3999.8, 3999.9, 3994.0, 3999.3);
    assert.equal(scan("liquidity-sweep", t.forming(), t.now).candidates.length, 1);
  });

  it("the first sweep's own low becomes new liquidity: sweeping THAT is a new, separate setup", () => {
    const t = sweepTape([3999.8, 3999.9, 3993.5, 3999.4]);
    t.flat(5, 4000, 2, 0).add(3999.8, 3999.9, 3993.0, 3999.3);
    const { candidates } = scan("liquidity-sweep", t.forming(), t.now);
    assert.equal(candidates.length, 2);
    assert.match(candidates[1].setup.confirmations[0].text, /a swing low/);
  });

  it("a pivot isn't usable before its right side has closed (no future bars)", () => {
    const t = new Tape().flat(70, 4000, 2, 0);
    t.add(4000, 4001, 3995, 3999); // would-be swing low...
    t.add(3999, 4000, 3993.5, 3999.6); // ...swept by the very next bar: the pivot wasn't confirmed yet
    assert.equal(scan("liquidity-sweep", t.forming(), t.now).candidates.length, 0);
  });

  it("'structure' confirmation waits for a close beyond the sweep bar's high", () => {
    SWEEP_CONFIG.confirmation = "structure";
    const t = sweepTape([3999.8, 3999.9, 3993.5, 3999.4]);
    assert.equal(scan("liquidity-sweep", t.forming(), t.now).candidates.length, 0, "not confirmed yet");
    t.add(3999.4, 4001, 3999, 4000.6);
    const { candidates } = scan("liquidity-sweep", t.forming(), t.now);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].setup.entry, 4000.9);
  });

  it("mirrors: buy-side liquidity swept above equal highs is a SELL", () => {
    const t = sweepTape([3999.8, 3999.9, 3993.5, 3999.4]);
    const { candidates } = scan("liquidity-sweep", flip(t.forming()), t.now);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].setup.direction, "SELL");
    assert.ok(candidates[0].setup.stopLoss > 8000 - 3993.5);
  });
});

describe("Asian range breakout", () => {
  /** Day before + an Asian session 00:00–07:00 UTC in 3998–4002, then the given bars from 07:00 UTC. */
  const asianTape = (dayIso: string, after: [number, number, number, number][]) => {
    const t = new Tape(900, Date.parse(`${dayIso}T00:00:00Z`) / 1000 - 86400);
    t.flat(96, 4000, 1, 0.4); // the previous day
    // Asia: 28 small bars wandering between 3998 and 4002.
    const lows = [3998, 3999, 4000, 4001, 4000, 3999];
    for (let k = 0; k < 28; k++) t.add(lows[k % 6] + 0.2, lows[k % 6] + 1, lows[k % 6], lows[k % 6] + 0.8);
    for (const b of after) t.add(...b);
    return t;
  };
  const breakoutBar: [number, number, number, number] = [4001.5, 4005.5, 4001, 4005]; // body 3.5 of a 4.5 range

  it("winter (GMT): a 07:00 UTC bar is before London's 08:00 open — no trade; the 08:00 UTC bar is", () => {
    const early = asianTape("2026-01-14", [breakoutBar]);
    assert.equal(scan("asian-range", early.forming(), early.now).candidates.length, 0);
    const later = asianTape("2026-01-14", [[4000, 4001, 3999, 4000], [4000, 4001, 3999, 4000.5], [4000.5, 4001.5, 3999.5, 4000.2], [4000.2, 4001, 3999, 4001.5], breakoutBar]);
    const { candidates } = scan("asian-range", later.forming(), later.now);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].setup.variant, "breakout");
    assert.equal(new Date(candidates[0].setup.triggerBarTime * 1000).toISOString(), "2026-01-14T08:00:00.000Z");
  });

  it("summer (BST, London = UTC+1): the 07:00 UTC bar IS London's 08:00 open — daylight saving handled", () => {
    const t = asianTape("2026-07-15", [breakoutBar]);
    const { candidates } = scan("asian-range", t.forming(), t.now);
    assert.equal(candidates.length, 1);
    const s = candidates[0].setup;
    assert.equal(s.zone?.high, 4002);
    assert.equal(s.zone?.low, 3998);
    assert.equal(s.takeProfit, 4006); // measure rule: 4002 + range height 4
  });

  it("a weak breakout bar (small body) isn't a breakout", () => {
    const t = asianTape("2026-07-15", [[4004, 4005.5, 4001, 4004.6]]);
    assert.equal(scan("asian-range", t.forming(), t.now).candidates.length, 0);
  });

  it("retest: a later touch of the broken high that closes above it is a second, separate setup", () => {
    const t = asianTape("2026-07-15", [breakoutBar, [4005, 4006, 4004, 4005.5], [4004.8, 4005, 4002.1, 4004.6]]);
    const { candidates } = scan("asian-range", t.forming(), t.now);
    assert.deepEqual(candidates.map((c) => c.setup.variant), ["breakout", "retest"]);
  });

  it("false breakout: a close back inside the range is marked and no retest is taken", () => {
    const t = asianTape("2026-07-15", [breakoutBar, [4005, 4005, 4000.5, 4001], [4001, 4002.4, 4001.8, 4002.3]]);
    const { candidates, zones } = scan("asian-range", t.forming(), t.now);
    assert.deepEqual(candidates.map((c) => c.setup.variant), ["breakout"]);
    assert.equal(zones.find((z) => z.kind === "asian-range")?.state, "false breakout up");
  });

  it("one breakout per side per day", () => {
    const t = asianTape("2026-07-15", [breakoutBar, [4005, 4006, 4004.5, 4005.8], [4005.8, 4010, 4005.5, 4009.5]]);
    assert.equal(scan("asian-range", t.forming(), t.now).candidates.filter((c) => c.setup.variant === "breakout").length, 1);
  });

  it("the session times are configuration (another Asian window changes the range)", () => {
    const saved = { ...ASIAN_CONFIG.asia };
    ASIAN_CONFIG.asia.end = "03:00";
    try {
      const t = asianTape("2026-07-15", [breakoutBar]);
      const z = scan("asian-range", t.forming(), t.now).zones.find((x) => x.kind === "asian-range");
      assert.ok(z && z.label.includes("2026-07-15"));
    } finally {
      Object.assign(ASIAN_CONFIG.asia, saved);
    }
  });
});

describe("Mean reversion", () => {
  /** A clean sideways range (sine wave ~3996–4004) ending at a trough, then two bars pushing into support. */
  const rangeTape = (last: [number, number, number, number]) => {
    const t = new Tape();
    for (let k = 0; k <= 135; k++) {
      const c = 4000 + 4 * Math.sin((2 * Math.PI * k) / 20);
      const o = 4000 + 4 * Math.sin((2 * Math.PI * (k - 1)) / 20);
      t.add(o, Math.max(o, c) + 0.4, Math.min(o, c) - 0.4, c);
    }
    // Lower lows with long lower wicks (closes stay near support: not a breakout).
    t.add(3996, 3996.2, 3994.4, 3995.3).add(3995.3, 3995.6, 3993.3, 3994.9).add(...last);
    return t;
  };
  const atLast = (t: Tape) => scan("mean-reversion", t.forming(), t.now).candidates.filter((c) => c.index === t.bars.length - 1);

  it("buys a rejection at support with band extension and a bullish divergence — target the far side, half at the middle", () => {
    const t = rangeTape([3995.0, 3996.6, 3993.1, 3996.4]);
    const buys = atLast(t);
    assert.equal(buys.length, 1);
    const s = buys[0].setup;
    assert.equal(s.direction, "BUY");
    assert.equal(s.variant, "reversal");
    assert.ok(s.takeProfit > 4003, "targets the other side of the range");
    assert.ok(s.management.partialAtR !== null && s.management.partialShare === 0.5, "half off at the range's middle");
    assert.ok(s.confirmations.some((c) => /divergence/.test(c.text)));
  });

  it("deeply oversold (RSI ~25) without a rejection bar is NOT a signal", () => {
    assert.equal(atLast(rangeTape([3995.0, 3995.3, 3993.1, 3993.4])).length, 0);
  });

  it("a genuine breakout (a strong close well below support) switches the range off", () => {
    const t = rangeTape([3994.9, 3995.0, 3990.0, 3990.2]);
    t.add(3990.2, 3996.0, 3990.0, 3995.8);
    assert.equal(atLast(t).length, 0);
  });

  it("mirrors: the range upside down sells a rejection at resistance", () => {
    const t = rangeTape([3995.0, 3996.6, 3993.1, 3996.4]);
    const sells = scan("mean-reversion", flip(t.forming()), t.now).candidates.filter((c) => c.index === t.bars.length - 1);
    assert.equal(sells.length, 1);
    assert.equal(sells[0].setup.direction, "SELL");
  });
});

describe("Volatility expansion", () => {
  /** A long quiet squeeze around 4000 (bars 0.4 tall after normal ones), then the given bars. */
  const squeezeTape = (after: [number, number, number, number][]) => {
    const t = new Tape().flat(100, 4000, 2.5, 1.2);
    t.flat(30, 4000, 0.4, 0.1);
    for (const b of after) t.add(...b);
    return t;
  };
  const expansion: [number, number, number, number] = [4000.05, 4001.3, 4000, 4001.25]; // ~2-3× the squeezed ATR, closes at the top

  it("squeeze + expansion beyond the 20-bar high + a follow-through bar = BUY on the follow-through close", () => {
    const t = squeezeTape([expansion, [4001.25, 4001.6, 4001, 4001.5]]);
    const { candidates } = scan("volatility-expansion", t.forming(), t.now);
    assert.equal(candidates.length, 1, JSON.stringify(candidates.map((c) => c.setup.id)));
    const s = candidates[0].setup;
    assert.equal(s.index ?? candidates[0].index, t.bars.length - 1);
    assert.equal(s.direction, "BUY");
    // Volatility-adjusted stop: 1.5 ATR below the close (plus spread).
    assert.ok(Math.abs(s.entry - s.stopLoss - (1.5 * s.atr + 0.6)) < 0.03, `${s.entry} ${s.stopLoss} ${s.atr}`);
  });

  it("without follow-through (the next bar closes back below the breakout level) it's an isolated spike", () => {
    const t = squeezeTape([expansion, [4001.25, 4001.3, 4000, 4000.1]]);
    assert.equal(scan("volatility-expansion", t.forming(), t.now).candidates.length, 0);
  });

  it("ATR expansion alone isn't a signal: a big bar closing mid-range, or not beyond the 20-bar high", () => {
    const t = squeezeTape([[4000.05, 4001.3, 3999, 4000.2], [4000.2, 4000.6, 4000, 4000.5]]);
    assert.equal(scan("volatility-expansion", t.forming(), t.now).candidates.length, 0);
  });

  it("a shock bar (over 4 ATR) is not treated as an expansion entry", () => {
    const t = squeezeTape([[4000.05, 4006, 4000, 4005.9], [4005.9, 4006.5, 4005.5, 4006.2]]);
    assert.equal(scan("volatility-expansion", t.forming(), t.now).candidates.length, 0);
  });
});

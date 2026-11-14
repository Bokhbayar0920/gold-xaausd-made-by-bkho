/**
 * Strategy #4 (research, not live): Order Block, the last opposite candle before an impulsive break.
 *
 * BUY (no lookahead: an order block exists only once its impulse bar c has closed):
 *   origin     bar b, the last bearish candle (close < open) before the impulse: no bearish candle
 *              between b and c.
 *   impulse    bar c, the first of b+1 … b+4 (`impulseLookaheadBars`) to close above high[b] and above
 *              the highest high of the 10 bars before b (`swingLookbackBars`), with
 *              high[c] − low[b] >= 1.5 × ATR[b] (`minImpulseAtr`).
 *   zone       [low[b], high[b]] (bottom, top).
 *   fresh      between c+1 and i-1 no bar traded into the zone (every low above its top; so nothing
 *              closed below its bottom either), and the block hasn't produced a setup.
 *   trigger    bar i, at most 30 bars after c (`maxObAgeBars`): pulls back into the zone (low <= top),
 *              doesn't close below it (close >= bottom) and closes back above it (close > top), a bull
 *              bar (close > open) closing in its upper half. Several blocks tapped at once: the most
 *              recent is used, and every block bar i tapped is spent (it has been mitigated).
 *   stop       anchored at min(low[i], zone bottom): stop = anchor − (spread + 0.1 ATR)
 *   target     entry + 2 × risk + spread (the live pricing: R:R >= 2, spread <= 15% of the risk)
 * SELL: the same on the mirrored bars (the last bullish candle before a bearish impulse closing below
 * low[b] and the prior 10-bar low, with high[b] − low[c] >= 1.5 × ATR[b]; zone [low[b], high[b]];
 * retest high[i] >= bottom, close <= top, close < bottom with a bear bar in its lower half; stop anchored
 * at max(high[i], zone top)).
 *
 * Filtered by the live Strict Trend gates (./gates.ts). Isolated: not one of the live DETECTORS, so it
 * never reaches the dashboard verdict or the alerts. Measure it with ./backtest.ts.
 */
import { TIMEFRAME_SECONDS } from "../../candles";
import type { Candle } from "../../types";
import { dmi, ema, mirror } from "../setups/ta";
import type { SetupSide } from "../setups/types";
import { closedBars, directionChart, passesGates, priceSetup, trackOutcome } from "./gates";
import type { ScanInput, StrategySignal } from "./types";

export const OB_RULES = {
  /** The impulse completes within this many bars after the origin candle. */
  impulseLookaheadBars: 4,
  /** high[c] − low[b], in ATR[b]. */
  minImpulseAtr: 1.5,
  /** The impulse closes beyond the extreme of this many bars before the origin candle. */
  swingLookbackBars: 10,
  /** Bars after the impulse bar to wait for a retest. */
  maxObAgeBars: 30,
} as const;

export interface OrderBlock {
  /** Origin candle and the impulse bar that confirmed it. */
  b: number;
  c: number;
  bottom: number;
  top: number;
}

/** Long side: the bullish order block confirmed by impulse bar `c`, or null. Uses bars up to `c` only. */
export function orderBlockAt(bars: Candle[], c: number, atr: number[]): OrderBlock | null {
  const bar = bars[c];
  for (let b = c - 1; b >= Math.max(OB_RULES.swingLookbackBars, c - OB_RULES.impulseLookaheadBars); b--) {
    const origin = bars[b];
    if (!(origin.close < origin.open)) continue; // the nearest bearish candle before c is the only candidate
    const unit = atr[b];
    if (!(unit > 0)) return null;
    let prior = -Infinity;
    for (let k = b - OB_RULES.swingLookbackBars; k < b; k++) prior = Math.max(prior, bars[k].high);
    const breaks = (k: number) => bars[k].close > origin.high && bars[k].close > prior && bars[k].high - origin.low >= OB_RULES.minImpulseAtr * unit;
    if (!breaks(c)) return null;
    for (let k = b + 1; k < c; k++) if (breaks(k)) return null; // an earlier bar already confirmed this block
    return { b, c, bottom: origin.low, top: origin.high };
  }
  return null;
}

/**
 * Long side: the blocks (most recent first) that bar `i` retests and rejects. `blocks[c]` is the block
 * confirmed by bar c (orderBlockAt); `spent` holds the origin bars of blocks that produced a setup.
 * Also returns every fresh block bar i tapped, rejected or not (they're mitigated from here on).
 */
export function orderBlockRetests(bars: Candle[], i: number, blocks: readonly (OrderBlock | null)[], spent: ReadonlySet<number>): { hits: OrderBlock[]; tapped: OrderBlock[] } {
  const bar = bars[i];
  const confirmed = bar.close > bar.open && bar.close > (bar.high + bar.low) / 2;
  const hits: OrderBlock[] = [];
  const tapped: OrderBlock[] = [];
  let lowest = Infinity; // lowest low strictly between the impulse bar and bar i
  for (let c = i - 1; c >= Math.max(0, i - OB_RULES.maxObAgeBars); c--) {
    const ob = blocks[c];
    if (ob && !spent.has(ob.b) && lowest > ob.top && bar.low <= ob.top) {
      tapped.push(ob);
      if (confirmed && bar.close >= ob.bottom && bar.close > ob.top) hits.push(ob);
    }
    lowest = Math.min(lowest, bars[c].low);
  }
  return { hits, tapped };
}

/** Every order-block setup on one chart, both sides, priced and tracked to its outcome. */
export function scanOrderBlock({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30 }: ScanInput): StrategySignal[] {
  const period = TIMEFRAME_SECONDS[tf];
  const closed = closedBars(bars, period, nowSec);
  const dir = directionChart(dirBars, dirTf);
  const trade = dmi(bars); // ADX and ATR are the same on the mirror image
  const out: StrategySignal[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const ema20 = ema(
      b.map((c) => c.close),
      20,
    );
    const blocks = b.map((_, c) => orderBlockAt(b, c, trade.atr));
    const spent = new Set<number>();
    const real = (v: number) => (side === "long" ? v : -v);
    for (let i = Math.max(30, from); i < closed; i++) {
      const { hits, tapped } = orderBlockRetests(b, i, blocks, spent);
      if (tapped.length === 0) continue;
      const closeTime = b[i].time + period;
      if (passesGates(tf, side, i, closeTime, trade.adx, b[i].close, ema20[i], trade.atr[i], dir)) {
        for (const ob of hits) {
          const priced = priceSetup({ stopAnchor: Math.min(b[i].low, ob.bottom), target: null }, b[i].close, trade.atr[i], spread);
          if (!priced) continue;
          const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
          out.push({
            id: `${tf}:order-block:${side}:${bars[i].time}`,
            strategy: "order-block",
            tf,
            directionTf: dirTf,
            side,
            index: i,
            triggeredAt: new Date(closeTime * 1000).toISOString(),
            levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
            outcome,
            doneAt,
            // The zone's entry edge (BUY: its top; SELL: its bottom), keyed to the origin candle and side.
            level: { key: `${tf}:${side}:ob:${bars[ob.b].time}`, price: real(ob.top) },
          });
          break;
        }
      }
      for (const ob of tapped) spent.add(ob.b); // tapped once: mitigated, whatever the gates said
    }
  }
  return out;
}

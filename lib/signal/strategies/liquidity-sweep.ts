/**
 * Strategy #1 (research, not live): Previous High / Low Liquidity Sweep.
 *
 * BUY: price runs the stops under a clear, untouched swing low and is rejected straight back.
 *   swing low  a pivot low with 3 higher lows on each side (`pivotStrength`), the lowest low of the
 *              15 bars up to it (`swingWindow`), within the last 30 bars (`swingLookback`), and not
 *              traded below since (un-swept). Its right-hand bars all closed before the trigger bar.
 *   trigger    bar i trades below it (low < swing low) and closes back above it (close > swing low),
 *              with a lower rejection wick of at least 40% of its range and the close in its upper half.
 *              If bar i takes out several swing lows, the level is the lowest one it closed back above.
 *   stop       anchored at low[i]: stop = low[i] − (spread + 0.1 ATR)
 *   target     entry + 2 × risk + spread (the live pricing: R:R ≥ 2, spread ≤ 15% of the risk)
 * SELL: the same on the mirrored bars (a sweep above a swing high that closes back below it; stop
 * anchored at high[i]).
 *
 * Filtered by the live Strict Trend gates (./gates.ts): trading-chart ADX > 22, news and Asian-session
 * windows, at most 2 ATR from the 20 EMA, and the direction chart trending the trade's way.
 *
 * Isolated: not one of the live DETECTORS, so it never reaches the dashboard verdict or the alerts.
 * Measure it with ./backtest.ts first. A swept level is gone (the un-swept rule), and the backtest
 * also counts each swing level only once.
 */
import { TIMEFRAME_SECONDS } from "../../candles";
import type { Candle } from "../../types";
import { dmi, ema, mirror } from "../setups/ta";
import type { SetupSide } from "../setups/types";
import { closedBars, directionChart, passesGates, priceSetup, trackOutcome } from "./gates";
import type { ScanInput, StrategySignal } from "./types";

export const SWEEP_RULES = {
  /** The swing must lie within this many bars before the trigger bar. */
  swingLookback: 30,
  /** ... and be the lowest low of this many bars ending at it (a clear swing, not a dip inside a decline). */
  swingWindow: 15,
  /** Higher lows required on each side of the pivot. */
  pivotStrength: 3,
  /** Rejection wick: at least this share of the trigger bar's range. */
  minWickShare: 0.4,
} as const;

export interface Sweep {
  /** The swept swing low (side space) and its bar index. */
  level: number;
  pivot: number;
  /** The sweep's extreme, low[i]. */
  stopAnchor: number;
}

/** Long side: does bar `i` sweep an un-swept swing low and close back above it? Uses bars up to `i` only. */
export function detectSweep(b: Candle[], i: number): Sweep | null {
  const bar = b[i];
  const range = bar.high - bar.low;
  if (!(range > 0)) return null;
  if (!(bar.close > (bar.high + bar.low) / 2)) return null; // close in the upper half
  if (Math.min(bar.open, bar.close) - bar.low < SWEEP_RULES.minWickShare * range) return null; // rejection wick

  const s = SWEEP_RULES.pivotStrength;
  const first = Math.max(s, SWEEP_RULES.swingWindow - 1, i - SWEEP_RULES.swingLookback);
  let best: Sweep | null = null;
  let since = Infinity; // lowest low strictly between the pivot candidate and bar i
  for (let p = i - 1; p >= first; p--) {
    const level = b[p].low;
    const candidate =
      p + s <= i - 1 && // its right-hand bars closed before the trigger
      since >= level && // un-swept until bar i
      bar.low < level &&
      bar.close > level;
    if (candidate && (!best || level < best.level) && isSwingLow(b, p, s)) best = { level, pivot: p, stopAnchor: bar.low };
    since = Math.min(since, level);
  }
  return best;
}

function isSwingLow(b: Candle[], p: number, s: number): boolean {
  const level = b[p].low;
  for (let k = 1; k <= s; k++) if (!(b[p - k].low > level && b[p + k].low > level)) return false;
  for (let k = p - SWEEP_RULES.swingWindow + 1; k < p; k++) if (b[k].low < level) return false;
  return true;
}

/** Every liquidity-sweep setup on one chart, both sides, priced and tracked to its outcome. */
export function scanLiquiditySweep({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30 }: ScanInput): StrategySignal[] {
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
    const real = (v: number) => (side === "long" ? v : -v);
    for (let i = Math.max(30, from); i < closed; i++) {
      const closeTime = b[i].time + period;
      if (!passesGates(tf, side, i, closeTime, trade.adx, b[i].close, ema20[i], trade.atr[i], dir)) continue;
      const sweep = detectSweep(b, i);
      if (!sweep) continue;
      const priced = priceSetup({ stopAnchor: sweep.stopAnchor, target: null }, b[i].close, trade.atr[i], spread);
      if (!priced) continue;
      const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
      out.push({
        id: `${tf}:liquidity-sweep:${side}:${bars[i].time}`,
        strategy: "liquidity-sweep",
        tf,
        directionTf: dirTf,
        side,
        index: i,
        triggeredAt: new Date(closeTime * 1000).toISOString(),
        levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
        outcome,
        doneAt,
        level: { key: `${tf}:${side}:${bars[sweep.pivot].time}`, price: real(sweep.level) },
      });
    }
  }
  return out;
}

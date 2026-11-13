/**
 * The live Strict Trend gates and pricing (lib/signal/setups/engine.ts scanTimeframe and priceSetup),
 * for the research strategies in this folder and their backtest. engine.ts keeps its own private
 * copies and is not touched: these read the same SETUP_RULES and the same time guardrail
 * (triggerTimeBlocked), so a threshold changed there changes here too.
 *
 * At a trigger bar, in the engine's order:
 *   1. the trading chart's ADX(14) above 22
 *   2. not in a news window (scalp and day charts) or the Asian session (scalp charts)
 *   3. the close at most 2 ATR from the trading chart's 20 EMA
 *   4. the direction chart (last bar closed by then): ADX above 25 and rising over 3 bars, DI on the
 *      trade's side, close on the trade's side of its own 20 EMA
 * Then the pricing: risk above 0, spread at most 15% of the risk, reward at least twice the risk.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import { SETUP_RULES, triggerTimeBlocked } from "../setups/engine";
import { dmi, ema, type Dmi } from "../setups/ta";
import type { SetupSide } from "../setups/types";

export interface Priced {
  fill: number;
  stop: number;
  target: number;
  rr: number;
}

/**
 * Side-space levels (a short is a long on the mirror image): entry = close + spread,
 * stop = anchor − (spread + 0.1 ATR), target = the given one or entry + 2 × risk + spread.
 * Null when risk ≤ 0, the spread is over 15% of the risk, or reward is under twice the risk.
 */
export function priceSetup(raw: { stopAnchor: number; target: number | null }, close: number, atr: number, spread: number): Priced | null {
  const fill = close + spread;
  const stop = raw.stopAnchor - (spread + SETUP_RULES.bufferAtr * atr);
  const risk = fill - stop;
  if (!(risk > 0)) return null;
  if (spread > SETUP_RULES.maxSpreadRiskShare * risk) return null;
  const target = raw.target ?? fill + 2 * risk + spread;
  const rr = (target - fill) / risk;
  return rr >= SETUP_RULES.minRewardToRisk ? { fill, stop, target, rr } : null;
}

/** The close is more than 2 ATR from the 20 EMA (an exhausted move). NaN inputs count as overextended. */
export const overextended = (close: number, ema20: number, atr: number) => !(Math.abs(close - ema20) <= SETUP_RULES.maxEmaStretchAtr * atr);

/** Bars before this index are closed at `nowSec` (the last bar always counts as forming, like the engine). */
export function closedBars(bars: Candle[], period: number, nowSec: number): number {
  let closed = bars.length - 1;
  while (closed > 0 && bars[closed - 1].time + period > nowSec) closed--;
  return closed;
}

export interface DirectionChart {
  bars: Candle[];
  dmi: Dmi;
  ema20: number[];
  period: number;
}

export const directionChart = (bars: Candle[], tf: ChartTimeframe): DirectionChart => ({
  bars,
  dmi: dmi(bars),
  ema20: ema(bars.map((c) => c.close), 20),
  period: TIMEFRAME_SECONDS[tf],
});

/** The direction chart's trend at `closeTime`, from its last bar closed by then. */
export function directionTrend(d: DirectionChart, closeTime: number): "up" | "down" | "none" {
  // Bars are oldest first: binary search for the last one with time + period <= closeTime.
  let lo = 0;
  let hi = d.bars.length - 1;
  let j = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (d.bars[mid].time + d.period <= closeTime) {
      j = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (j < 0) return "none";
  const adx = d.dmi.adx[j];
  const before = j - SETUP_RULES.adxRiseBars >= 0 ? d.dmi.adx[j - SETUP_RULES.adxRiseBars] : NaN;
  if (!(adx > SETUP_RULES.minDirectionAdx && adx > before)) return "none";
  const di = d.dmi.plusDi[j] > d.dmi.minusDi[j] ? "up" : "down";
  const emaOk = di === "up" ? d.bars[j].close > d.ema20[j] : d.bars[j].close < d.ema20[j];
  return emaOk ? di : "none";
}

/** Gates 1-4 at bar `i` (side space for close, EMA and ATR; ADX comes from the real bars). */
export function passesGates(
  tf: ChartTimeframe,
  side: SetupSide,
  i: number,
  closeTime: number,
  tradeAdx: number[],
  close: number,
  ema20: number,
  atr: number,
  dir: DirectionChart,
): boolean {
  if (!(tradeAdx[i] > SETUP_RULES.minTradeAdx)) return false;
  if (triggerTimeBlocked(tf, closeTime)) return false;
  if (overextended(close, ema20, atr)) return false;
  return directionTrend(dir, closeTime) === (side === "long" ? "up" : "down");
}

/** First bar after `i` touching the stop or the target, side space. The stop wins a bar that touches both. */
export function trackOutcome(b: Candle[], i: number, stop: number, target: number): { doneAt: number | null; outcome: "target" | "stop" | null } {
  for (let k = i + 1; k < b.length; k++) {
    if (b[k].low <= stop) return { doneAt: k, outcome: "stop" };
    if (b[k].high >= target) return { doneAt: k, outcome: "target" };
  }
  return { doneAt: null, outcome: null };
}

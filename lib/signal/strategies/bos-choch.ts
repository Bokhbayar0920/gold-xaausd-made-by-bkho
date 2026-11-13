/**
 * Strategy #3 (research, not live): BOS / CHoCH, break of structure and change of character.
 *
 * Swings (confirmed only, no lookahead):
 *   swing high  bar p whose high is above the highs of the 3 bars on each side (`swingStrength`) and
 *               not exceeded in the 12 bars before it (`swingLookback`); a swing low is the mirror.
 *               It becomes usable at bar i only when its right-hand bars closed before i: p + 3 <= i - 1.
 *   structure   from the last two confirmed swing highs (SH_prev, SH_last) and lows (SL_prev, SL_last):
 *               UP = higher high and higher low, DOWN = lower high and lower low, anything else is
 *               mixed and gives no setup.
 * BUY at bar i:
 *   break       the first close above SH_last's high since it formed (no earlier close above it, so
 *               close[i-1] <= the level too), SH_last at most 40 bars old (`maxSwingAgeBars`), a bull
 *               bar with a body >= 0.5 ATR[i] (`minBreakBodyAtr`) closing in its top 40%
 *               (`breakCloseTopShare`).
 *   subtype     "BOS" when the structure was UP (continuation), "CHoCH" when it was DOWN (shift).
 *   stop        anchored at the protected swing low SL_last (below the close): anchor − (spread + 0.1 ATR)
 *   target      entry + 2 × risk + spread (the live pricing: R:R >= 2, spread <= 15% of the risk)
 * SELL: the same on the mirrored bars (first decisive close below SL_last; "BOS" after DOWN, "CHoCH"
 * after UP; stop anchored at the protected swing high SH_last).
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

export const STRUCTURE_RULES = {
  /** Strictly lower highs (higher lows) required on each side of a swing; also its confirmation delay. */
  swingStrength: 3,
  /** A swing high is not exceeded in this many bars before it (a swing low: not undercut). */
  swingLookback: 12,
  /** A swing older than this many bars can't be broken for a setup. */
  maxSwingAgeBars: 40,
  /** The breakout bar's body, in ATR[i]. */
  minBreakBodyAtr: 0.5,
  /** A bullish break closes within this top share of its range (bearish: bottom share). */
  breakCloseTopShare: 0.4,
} as const;

export interface Swing {
  p: number;
  price: number;
}

export type Structure = "UP" | "DOWN" | "MIXED";

export interface StructureBreak {
  subtype: "BOS" | "CHoCH";
  /** The swing high whose level bar i closed above. */
  broken: Swing;
  /** The swing low the stop sits behind. */
  protectedSwing: Swing;
}

export function swingHighAt(b: Candle[], p: number): boolean {
  const s = STRUCTURE_RULES.swingStrength;
  if (p - Math.max(s, STRUCTURE_RULES.swingLookback) < 0 || p + s >= b.length) return false;
  const h = b[p].high;
  for (let k = 1; k <= s; k++) if (!(b[p - k].high < h && b[p + k].high < h)) return false;
  for (let k = p - STRUCTURE_RULES.swingLookback; k < p; k++) if (b[k].high > h) return false;
  return true;
}

export function swingLowAt(b: Candle[], p: number): boolean {
  const s = STRUCTURE_RULES.swingStrength;
  if (p - Math.max(s, STRUCTURE_RULES.swingLookback) < 0 || p + s >= b.length) return false;
  const l = b[p].low;
  for (let k = 1; k <= s; k++) if (!(b[p - k].low > l && b[p + k].low > l)) return false;
  for (let k = p - STRUCTURE_RULES.swingLookback; k < p; k++) if (b[k].low < l) return false;
  return true;
}

/** From the last two confirmed swing highs and lows (oldest first). */
export function structureOf(highs: readonly Swing[], lows: readonly Swing[]): Structure {
  if (highs.length < 2 || lows.length < 2) return "MIXED";
  const [hPrev, hLast] = highs.slice(-2);
  const [lPrev, lLast] = lows.slice(-2);
  if (hLast.price > hPrev.price && lLast.price > lPrev.price) return "UP";
  if (hLast.price < hPrev.price && lLast.price < lPrev.price) return "DOWN";
  return "MIXED";
}

/**
 * Long side: does bar `i` break structure upward? `highs` and `lows` are the swings confirmed before
 * bar i (p + swingStrength <= i - 1), oldest first.
 */
export function detectBreak(b: Candle[], i: number, atr: number[], highs: readonly Swing[], lows: readonly Swing[]): StructureBreak | null {
  const state = structureOf(highs, lows);
  if (state === "MIXED") return null;
  const sh = highs[highs.length - 1];
  const sl = lows[lows.length - 1];
  if (i - sh.p > STRUCTURE_RULES.maxSwingAgeBars) return null;
  const bar = b[i];
  const range = bar.high - bar.low;
  if (!(bar.close > sh.price && bar.close > bar.open)) return null;
  if (!(bar.close - bar.open >= STRUCTURE_RULES.minBreakBodyAtr * atr[i])) return null;
  if (!(bar.high - bar.close <= STRUCTURE_RULES.breakCloseTopShare * range)) return null;
  for (let k = sh.p + 1; k < i; k++) if (b[k].close > sh.price) return null; // not the first close above
  if (!(sl.price < bar.close)) return null;
  return { subtype: state === "UP" ? "BOS" : "CHoCH", broken: sh, protectedSwing: sl };
}

/** Every BOS / CHoCH setup on one chart, both sides, priced and tracked to its outcome. */
export function scanBosChoch({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30 }: ScanInput): StrategySignal[] {
  const period = TIMEFRAME_SECONDS[tf];
  const closed = closedBars(bars, period, nowSec);
  const dir = directionChart(dirBars, dirTf);
  const trade = dmi(bars); // ADX and ATR are the same on the mirror image
  const s = STRUCTURE_RULES.swingStrength;
  const out: StrategySignal[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const ema20 = ema(
      b.map((c) => c.close),
      20,
    );
    const highs: Swing[] = [];
    const lows: Swing[] = [];
    const real = (v: number) => (side === "long" ? v : -v);
    for (let i = 0; i < closed; i++) {
      // The swing whose last confirming bar is i - 1 becomes known before bar i is judged.
      const p = i - 1 - s;
      if (p >= 0 && swingHighAt(b, p)) highs.push({ p, price: b[p].high });
      if (p >= 0 && swingLowAt(b, p)) lows.push({ p, price: b[p].low });
      if (i < Math.max(30, from)) continue;
      const closeTime = b[i].time + period;
      if (!passesGates(tf, side, i, closeTime, trade.adx, b[i].close, ema20[i], trade.atr[i], dir)) continue;
      const brk = detectBreak(b, i, trade.atr, highs, lows);
      if (!brk) continue;
      const priced = priceSetup({ stopAnchor: brk.protectedSwing.price, target: null }, b[i].close, trade.atr[i], spread);
      if (!priced) continue;
      const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
      out.push({
        id: `${tf}:bos-choch:${side}:${bars[i].time}`,
        strategy: "bos-choch",
        tf,
        directionTf: dirTf,
        side,
        index: i,
        triggeredAt: new Date(closeTime * 1000).toISOString(),
        levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
        outcome,
        doneAt,
        level: { key: `${tf}:${side}:structure:${bars[brk.broken.p].time}`, price: real(brk.broken.price) },
        meta: { subtype: brk.subtype },
      });
    }
  }
  return out;
}

/**
 * Strategy #2 (research, not live): Fair Value Gap (FVG), imbalance and retest.
 *
 * BUY:
 *   gap        candles k-2, k-1, k: k-1 is a bullish displacement bar (body >= 1.0 × ATR[k-1], close in
 *              the top 35% of its range) and k's low is above k-2's high by at least 0.25 × ATR[k-1].
 *              The zone is [k-2 high, k low] (bottom, top).
 *   fresh      no close below the zone's bottom between k+1 and i-1 (that fills it), and the zone hasn't
 *              produced a setup yet.
 *   trigger    bar i, at most 25 bars after k: dips into the zone (low <= top), doesn't close below it
 *              (close >= bottom) and closes back above it (close > top), a bull bar (close > open) closing
 *              in its upper half. When several zones qualify, the most recent one is used, and every zone
 *              bar i retested is spent with it.
 *   stop       anchored at min(low[i], zone bottom): stop = anchor − (spread + 0.1 ATR)
 *   target     entry + 2 × risk + spread (the live pricing: R:R >= 2, spread <= 15% of the risk)
 * SELL: the same on the mirrored bars (a bearish gap high[k] < low[k-2], zone [high[k], low[k-2]],
 * invalidated by a close above its top, retest closing back below its bottom with a bear bar in its
 * lower half, stop anchored at max(high[i], zone top)).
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

export const FVG_RULES = {
  /** Smallest gap, in ATR of the displacement bar (filters micro-noise). */
  minGapAtr: 0.25,
  /** The displacement bar's body, in its own ATR. */
  minDisplacementBodyAtr: 1.0,
  /** The displacement bar closes within this top share of its range. */
  displacementCloseTopShare: 0.35,
  /** Bars after the gap's third candle to wait for a retest. */
  maxFvgAgeBars: 25,
} as const;

export interface FvgZone {
  /** The gap's third candle. */
  k: number;
  bottom: number;
  top: number;
}

/** Long side: the bullish gap completed by bar `k` (candles k-2, k-1, k), or null. */
export function fvgZoneAt(b: Candle[], k: number, atr: number[]): FvgZone | null {
  if (k < 2) return null;
  const d = b[k - 1];
  const unit = atr[k - 1];
  if (!(unit > 0)) return null;
  const range = d.high - d.low;
  if (!(d.close > d.open)) return null;
  if (!(d.close - d.open >= FVG_RULES.minDisplacementBodyAtr * unit)) return null;
  if (!(d.high - d.close <= FVG_RULES.displacementCloseTopShare * range)) return null;
  const bottom = b[k - 2].high;
  const top = b[k].low;
  if (!(top - bottom >= FVG_RULES.minGapAtr * unit)) return null;
  return { k, bottom, top };
}

/**
 * Long side: the zones (most recent first) that bar `i` retests and rejects. `zones[k]` is the gap
 * completed by bar k (fvgZoneAt); `spent` holds the k of zones that already produced a setup.
 */
export function fvgRetests(b: Candle[], i: number, zones: readonly (FvgZone | null)[], spent: ReadonlySet<number>): FvgZone[] {
  const bar = b[i];
  if (!(bar.close > bar.open && bar.close > (bar.high + bar.low) / 2)) return [];
  const hits: FvgZone[] = [];
  let lowestClose = Infinity; // lowest close strictly between the zone and bar i
  for (let k = i - 1; k >= Math.max(2, i - FVG_RULES.maxFvgAgeBars); k--) {
    const z = zones[k];
    if (z && !spent.has(k) && lowestClose >= z.bottom && bar.low <= z.top && bar.close >= z.bottom && bar.close > z.top) hits.push(z);
    lowestClose = Math.min(lowestClose, b[k].close);
  }
  return hits;
}

/** Every FVG setup on one chart, both sides, priced and tracked to its outcome. */
export function scanFvg({ tf, bars, dirTf, dirBars, nowSec, spread, from = 30 }: ScanInput): StrategySignal[] {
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
    const zones = b.map((_, k) => fvgZoneAt(b, k, trade.atr));
    const spent = new Set<number>();
    const real = (v: number) => (side === "long" ? v : -v);
    for (let i = Math.max(30, from); i < closed; i++) {
      const closeTime = b[i].time + period;
      if (!passesGates(tf, side, i, closeTime, trade.adx, b[i].close, ema20[i], trade.atr[i], dir)) continue;
      const hits = fvgRetests(b, i, zones, spent);
      for (const z of hits) {
        const priced = priceSetup({ stopAnchor: Math.min(b[i].low, z.bottom), target: null }, b[i].close, trade.atr[i], spread);
        if (!priced) continue;
        const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
        out.push({
          id: `${tf}:fvg:${side}:${bars[i].time}`,
          strategy: "fvg",
          tf,
          directionTf: dirTf,
          side,
          index: i,
          triggeredAt: new Date(closeTime * 1000).toISOString(),
          levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
          outcome,
          doneAt,
          // The zone's entry edge (BUY: its top; SELL: its bottom), keyed to the gap's third candle.
          level: { key: `${tf}:${side}:fvg:${bars[z.k].time}`, price: real(z.top) },
        });
        for (const h of hits) spent.add(h.k); // every zone this bar retested is spent with the setup
        break;
      }
    }
  }
  return out;
}

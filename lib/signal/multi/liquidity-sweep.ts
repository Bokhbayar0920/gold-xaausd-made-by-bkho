/**
 * Liquidity sweep. The name is SMC (supplementary); the mechanics are in the books: Brooks' failed
 * breakouts ("most breakouts fail", a breakout beyond a prior swing that reverses traps traders and
 * fuels the move back), Lien's "Filtering False Breakouts" (ch. 9: a new extreme that quickly
 * reverses), and Murphy's support and resistance (ch. 4: stops cluster beyond obvious swing points).
 *
 * For a BULLISH sweep (sell-side liquidity below swing lows; bearish = mirror image), closed bars only:
 *   Levels        confirmed swing lows (a low beyond the 3 bars on each side, usable only once those
 *                 3 bars closed) from the last 80 bars; lows within 0.15 ATR of each other merge into
 *                 one "equal lows" level (more resting stops), at the lowest of them. A level counts
 *                 only while no bar has traded below it since it formed.
 *   Sweep at i    the bar trades below the level by 0.05–1.5 ATR (further is a breakout, not a
 *                 sweep) and CLOSES back above it, in the upper half of its range (rejection).
 *                 "structure" confirmation (optional): a later close above the sweep bar's high
 *                 within 3 bars is the trigger instead.
 *   Once          a level is consumed by its first sweep: never signalled twice.
 *   Levels        entry = close + spread; stop below the sweep's low (spread + 0.1 ATR); target the
 *                 nearest confirmed swing high above (the buy-side liquidity on the other side).
 * Variant: "reversal" in a range, "continuation" when it sweeps a pullback low in a trend.
 */
import { SWEEP_CONFIG } from "./config";
import { closeLocation, type Pivot } from "./context";
import { SIDES, candidateFrom, type ModuleResult, type ScanInput, type StrategyModule } from "./setup";
import type { Candidate, Zone } from "./types";

export const SWEEP_SOURCES = [
  "Supplementary (SMC): liquidity sweep",
  "Brooks: failed breakouts trap traders",
  "Lien ch. 9: filtering false breakouts",
  "Murphy ch. 4: support and resistance",
];

interface Level {
  price: number;
  /** Pivots merged into it (equal lows). */
  touches: number;
  /** Bar the level became known (its newest pivot's confirmation). */
  knownAt: number;
  /** Bar of its oldest pivot. */
  firstIndex: number;
}

/** Equal-low levels known by bar i (pivots confirmed by i − 1), not traded through since they formed. */
export function levelsAt(lows: Pivot[], b: { low: number }[], i: number, atr: number, lookback: number, tolAtr: number): Level[] {
  const known = lows.filter((p) => p.confirmedAt <= i - 1 && p.index >= i - lookback).sort((p, q) => p.price - q.price);
  const levels: Level[] = [];
  for (const p of known) {
    const last = levels[levels.length - 1];
    if (last && p.price - last.price <= tolAtr * atr) {
      last.touches++;
      last.knownAt = Math.max(last.knownAt, p.confirmedAt);
      last.firstIndex = Math.min(last.firstIndex, p.index);
    } else levels.push({ price: p.price, touches: 1, knownAt: p.confirmedAt, firstIndex: p.index });
  }
  // Still resting: no low below it from its first pivot up to the bar before i.
  return levels.filter((l) => {
    for (let k = l.firstIndex + 1; k < i; k++) if (b[k].low < l.price) return false;
    return true;
  });
}

export const liquiditySweepModule: StrategyModule = {
  id: "liquidity-sweep",
  scan(input: ScanInput): ModuleResult {
    const c = SWEEP_CONFIG;
    const candidates: Candidate[] = [];
    const zones: Zone[] = [];
    const last = input.closed - 1;
    for (const side of SIDES) {
      const x = input.pair[side];
      const b = x.b;
      const real = (v: number) => Math.round((side === "long" ? v : -v) * 100) / 100;
      for (let i = Math.max(c.pivotStrength * 2 + 1, input.from); i <= last; i++) {
        const atr = x.atr[i];
        if (!(atr > 0)) continue;
        const bar = b[i];
        const swept = levelsAt(x.lows, b, i, atr, c.lookbackBars, c.equalTolAtr).filter(
          (l) => bar.low <= l.price - c.minPenetrationAtr * atr && bar.low >= l.price - c.maxPenetrationAtr * atr && bar.close > l.price,
        );
        if (!swept.length || closeLocation(bar) < c.minCloseLocation) continue;
        // The deepest-resting level (most stops) names the sweep; one signal per sweep bar.
        const level = swept.sort((p, q) => q.touches - p.touches || p.price - q.price)[0];

        let trigger = i;
        if (c.confirmation === "structure") {
          trigger = -1;
          for (let k = i + 1; k <= Math.min(last, i + c.structureBars); k++) {
            if (b[k].low < bar.low) break;
            if (b[k].close > bar.high) {
              trigger = k;
              break;
            }
          }
          if (trigger < 0) continue;
        }
        const fill = b[trigger].close + input.spread;
        // The nearest swing high above, known by the trigger bar: the other side's liquidity.
        const target = x.highs
          .filter((p) => p.confirmedAt <= trigger && p.price > fill)
          .reduce<number | null>((best, p) => (best === null || p.price < best ? p.price : best), null);
        if (target === null) continue;
        const regime = input.regime.regime[trigger];
        const trendAligned = regime === "trending" && input.regime.dir[trigger] === (side === "long" ? 1 : -1);
        const cand = candidateFrom(
          {
            strategy: "liquidity-sweep",
            variant: trendAligned ? "continuation" : "reversal",
            side,
            i: trigger,
            stopAnchor: bar.low,
            stopBufferAtr: c.stopBufferAtr,
            target,
            confirmations: [
              {
                key: `sweep:${input.tf}:${side}:${input.bars[i].time}`,
                text: `Swept ${level.touches > 1 ? `${level.touches} equal ${side === "long" ? "lows" : "highs"}` : `a swing ${side === "long" ? "low" : "high"}`} by ${((level.price - bar.low) / atr).toFixed(2)} ATR and closed back inside.`,
              },
              ...(trigger !== i ? [{ key: `sweep-structure:${input.tf}:${side}:${input.bars[trigger].time}`, text: "A later bar closed beyond the sweep bar (structure shift)." }] : []),
            ],
            invalidation: `A close back ${side === "long" ? "below" : "above"} the sweep's extreme means the breakout was real.`,
            explanation: `${side === "long" ? "Sell-side" : "Buy-side"} liquidity swept on ${input.tf} and rejected; target the opposite liquidity.`,
            sources: SWEEP_SOURCES,
            zone: { low: bar.low, high: level.price, label: `Swept ${side === "long" ? "low" : "high"} ${input.tf}` },
          },
          input,
        );
        if (cand) candidates.push(cand);
      }

      // Liquidity still resting at the last closed bar, for the dashboard.
      const atr = x.atr[last];
      if (atr > 0) {
        for (const l of levelsAt(x.lows, b, last + 1, atr, c.lookbackBars, c.equalTolAtr).slice(-3)) {
          zones.push({
            strategy: "liquidity-sweep",
            tf: input.tf,
            kind: "liquidity",
            side,
            low: real(l.price),
            high: real(l.price),
            state: l.touches > 1 ? `${l.touches} equal ${side === "long" ? "lows" : "highs"}` : "swing",
            since: input.bars[Math.min(l.knownAt, last)].time,
            label: `${side === "long" ? "Sell-side" : "Buy-side"} liquidity ${input.tf}`,
          });
        }
      }
    }
    return { candidates, zones };
  },
};

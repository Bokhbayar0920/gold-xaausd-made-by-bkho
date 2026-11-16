/**
 * Mean reversion inside a trading range — only for ranging markets (the router never runs it in a
 * trend). Murphy ch. 4 (support and resistance: buy near tested support), ch. 9 (Bollinger Bands:
 * in a trading range, touches of the outer bands are extended prices that tend to return to the
 * middle) and ch. 10 (RSI: oversold readings and divergences matter most in a sideways market,
 * never on their own); Brooks (trading ranges: buy low, sell high; most breakout attempts fail).
 *
 * For a LONG at the range's support (short = mirror image), closed bars only:
 *   Range        the same range detector as the Active / Range engine (range-engine.ts findRange:
 *                swing lows clustered as support and swing highs as resistance in the 60 bars
 *                before, ≥ 2.5 ATR apart, at most 3 closes outside).
 *   Broken?      a close more than 0.5 ATR below support with a strong body in the last 3 bars is
 *                a genuine breakout: the range is off (no signal, the dashboard says "broken").
 *   Extension    the bar's low reaches the lower Bollinger Band (20, 2σ) and the support
 *                (within 0.1 / 0.3 ATR).
 *   Momentum     RSI(14) ≤ 35, OR a bullish divergence (a lower low than the previous swing low
 *                within 30 bars, with a higher RSI). An oversold RSI alone never triggers.
 *   Price action a bull bar closing in the upper 40% of its range, back above the band and the
 *                support, still in the lower half of the range (no chasing).
 *   Levels       stop below the bar's low and the support (spread + 0.25 ATR); target just under
 *                the resistance (spread + 0.1 ATR); half off at the range's middle (partial).
 */
import { findRange } from "../setups/range-engine";
import { MEAN_REVERSION_CONFIG } from "./config";
import { bodySize, barRange, closeLocation } from "./context";
import { SIDES, candidateFrom, type ModuleResult, type ScanInput, type StrategyModule } from "./setup";
import type { Candidate, Zone } from "./types";

export const MEAN_REVERSION_SOURCES = [
  "Murphy ch. 4: support and resistance",
  "Murphy ch. 9: Bollinger Bands in trading ranges",
  "Murphy ch. 10: RSI and divergence in sideways markets",
  "Brooks: trading ranges, buy low / sell high",
];

export const meanReversionModule: StrategyModule = {
  id: "mean-reversion",
  scan(input: ScanInput): ModuleResult {
    const c = MEAN_REVERSION_CONFIG;
    const candidates: Candidate[] = [];
    const zones: Zone[] = [];
    const last = input.closed - 1;
    for (const side of SIDES) {
      const x = input.pair[side];
      const b = x.b;
      for (let i = input.from; i <= last; i++) {
        const atr = x.atr[i];
        if (!(atr > 0)) continue;
        const range = findRange(b, i, atr);
        if (!range) continue;
        const { support, resistance } = range;
        // A genuine breakout below support in the last 3 bars: the range no longer holds.
        let broken = false;
        for (let k = Math.max(0, i - 3); k < i; k++) {
          if (b[k].close < support - c.breakoutAtr * x.atr[k] && bodySize(b[k]) >= 0.5 * barRange(b[k])) broken = true;
        }
        if (broken) continue;
        const bar = b[i];
        if (!(bar.low <= x.bbLower[i] + c.bandTolAtr * atr)) continue;
        if (!(bar.low <= support + c.levelTolAtr * atr)) continue;

        const oversold = x.rsi[i] <= c.rsiOversold;
        const prev = x.lows.filter((p) => p.confirmedAt <= i - 1 && p.index >= i - c.divergenceBars).at(-1);
        const divergence = !!prev && bar.low < prev.price && x.rsi[i] > x.rsi[prev.index];
        if (!oversold && !divergence) continue;

        const mean = (support + resistance) / 2;
        if (!(bar.close > bar.open && closeLocation(bar) >= c.minCloseLocation && bar.close > x.bbLower[i] && bar.close > support && bar.close < mean)) continue;

        const target = resistance - c.targetBufferAtr * atr - input.spread;
        const fill = bar.close + input.spread;
        const stop = Math.min(bar.low, support) - (input.spread + c.stopBufferAtr * atr);
        const partialAtR = fill < mean && fill - stop > 0 ? Math.round(((mean - fill) / (fill - stop)) * 100) / 100 : null;
        const cand = candidateFrom(
          {
            strategy: "mean-reversion",
            variant: "reversal",
            side,
            i,
            stopAnchor: Math.min(bar.low, support),
            stopBufferAtr: c.stopBufferAtr,
            target,
            confirmations: [
              { key: `range:${input.tf}:${side}:${Math.round(support * 10)}`, text: `Range support tested (${range.supportTouches} touches; resistance ${range.resistanceTouches}).` },
              { key: `bollinger:${input.tf}:${input.bars[i].time}`, text: `Low reached the ${side === "long" ? "lower" : "upper"} Bollinger Band; closed back inside.` },
              {
                key: `rsi:${input.tf}:${input.bars[i].time}`,
                text: divergence
                  ? `RSI divergence: ${side === "long" ? "lower low with a higher RSI" : "higher high with a lower RSI"}.`
                  : `RSI ${(side === "long" ? x.rsi[i] : 100 - x.rsi[i]).toFixed(1)} (${side === "long" ? "oversold" : "overbought"}).`,
              },
              { key: `rejection:${input.tf}:${input.bars[i].time}`, text: `${side === "long" ? "Bull" : "Bear"} rejection bar closing in its ${side === "long" ? "upper" : "lower"} ${Math.round(100 - 100 * c.minCloseLocation)}%.` },
            ],
            invalidation: `A close beyond the range's ${side === "long" ? "support" : "resistance"} by ${c.breakoutAtr} ATR (a genuine breakout) ends the range.`,
            explanation: `Mean reversion from the range's ${side === "long" ? "support" : "resistance"} on ${input.tf}: extended to the band with ${divergence ? "a divergence" : "stretched RSI"} and a rejection bar; target the other side, half off at the middle.`,
            sources: MEAN_REVERSION_SOURCES,
            zone: { low: support, high: resistance, label: `Range ${input.tf}` },
            management: { breakEvenAtR: partialAtR ?? 1, partialShare: partialAtR !== null ? 0.5 : null, partialAtR },
          },
          input,
        );
        if (cand) candidates.push(cand);
      }
    }

    // The current range (real prices), or "broken", for the dashboard.
    const x = input.pair.long;
    const atr = x.atr[last];
    if (atr > 0) {
      const range = findRange(x.b, last + 1, atr);
      if (range) {
        const closeLast = x.b[last].close;
        const state =
          closeLast > range.resistance + MEAN_REVERSION_CONFIG.breakoutAtr * atr ? "broken up" : closeLast < range.support - MEAN_REVERSION_CONFIG.breakoutAtr * atr ? "broken down" : "holding";
        zones.push({
          strategy: "mean-reversion",
          tf: input.tf,
          kind: "range",
          side: null,
          low: Math.round(range.support * 100) / 100,
          high: Math.round(range.resistance * 100) / 100,
          state,
          since: input.bars[last].time,
          label: `Range ${input.tf} (${range.supportTouches}/${range.resistanceTouches} touches)`,
        });
      }
    }
    return { candidates, zones };
  },
};

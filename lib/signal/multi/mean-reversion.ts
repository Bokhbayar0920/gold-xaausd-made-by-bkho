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
 * Second trigger, the range FALSE BREAKOUT (Lien, "Filtering False Breakouts"; Brooks: most breakout
 * attempts from a range fail):
 *   Break        1–3 closes below the support of the range found before the break (by ≥ 0.05 ATR),
 *                none of them a genuine breakout (a strong-bodied close 0.5 ATR or more below).
 *   Return       then a bull bar closing back above the support, in the upper 40% of its range.
 *                RSI isn't required (a divergence is added as a confirmation when present).
 *   Levels       stop below the excursion's low (spread + 0.25 ATR); target just under the resistance.
 * Both are range trades: the validator rejects any entry more than 35% of the way across the range.
 */
import { findRange } from "../setups/range-engine";
import { MEAN_REVERSION_CONFIG } from "./config";
import { bodySize, barRange, closeLocation, type ChartContext } from "./context";
import { SIDES, candidateFrom, type ModuleResult, type ScanInput, type StrategyModule } from "./setup";
import type { Candidate, Zone } from "./types";

export const MEAN_REVERSION_SOURCES = [
  "Murphy ch. 4: support and resistance",
  "Murphy ch. 9: Bollinger Bands in trading ranges",
  "Murphy ch. 10: RSI and divergence in sideways markets",
  "Brooks: trading ranges, buy low / sell high",
];

/** Range trades: half off at the range's middle (and the stop to break-even there), the rest to the far side. */
function rangeManagement(fill: number, stop: number, mean: number) {
  const partialAtR = fill < mean && fill - stop > 0 ? Math.round(((mean - fill) / (fill - stop)) * 100) / 100 : null;
  return { breakEvenAtR: partialAtR ?? 1, partialShare: partialAtR !== null ? 0.5 : null, partialAtR };
}

/**
 * A range false breakout ending at bar i (side space, the long case): one or more closes below the
 * support of the range found BEFORE the break, then bar i, within `falseBreakBars`, a bull bar closing
 * back above the support in the upper part of its range. Null when bar i isn't such a return.
 */
function falseBreakout(x: ChartContext, i: number) {
  const c = MEAN_REVERSION_CONFIG;
  const b = x.b;
  const bar = b[i];
  if (!(bar.close > bar.open && closeLocation(bar) >= c.minCloseLocation)) return null;
  for (let j = i - 1; j >= Math.max(1, i - c.falseBreakBars); j--) {
    const atrJ = x.atr[j];
    if (!(atrJ > 0)) continue;
    const range = findRange(b, j, atrJ);
    if (!range) continue;
    const sup = range.support;
    if (b[j - 1].close < sup) continue; // it must have been inside the range before the break
    let outside = true;
    let genuine = false;
    for (let k = j; k < i; k++) {
      if (!(b[k].close < sup - c.falseBreakMinAtr * atrJ)) outside = false;
      // A strong-bodied close well beyond the edge is a genuine breakout: the range is off, no trade.
      if (b[k].close < sup - c.breakoutAtr * x.atr[k] && bodySize(b[k]) >= 0.5 * barRange(b[k])) genuine = true;
    }
    if (!outside) continue;
    if (genuine) return null;
    if (!(bar.close > sup)) return null;
    let low = Infinity;
    for (let k = j; k <= i; k++) low = Math.min(low, b[k].low);
    return { ...range, breakBar: j, low, bars: i - j };
  }
  return null;
}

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

        // A false breakout of the range, back inside: the failed break is the edge.
        const fb = falseBreakout(x, i);
        if (fb) {
          const bar = b[i];
          const prev = x.lows.filter((p) => p.confirmedAt <= fb.breakBar - 1 && p.index >= i - c.divergenceBars).at(-1);
          const divergence = !!prev && fb.low < prev.price && x.rsi[i] > x.rsi[prev.index];
          const cand = candidateFrom(
            {
              strategy: "mean-reversion",
              variant: "reversal",
              side,
              i,
              stopAnchor: fb.low,
              stopBufferAtr: c.stopBufferAtr,
              target: fb.resistance - c.targetBufferAtr * atr - input.spread,
              confirmations: [
                { key: `range:${input.tf}:${side}:${Math.round(fb.support * 10)}`, text: `Range ${side === "long" ? "support" : "resistance"} tested (${fb.supportTouches} touches; the other side ${fb.resistanceTouches}).` },
                {
                  key: `falsebreak:${input.tf}:${side}:${input.bars[fb.breakBar].time}`,
                  text: `False breakout: ${fb.bars} close${fb.bars > 1 ? "s" : ""} ${side === "long" ? "below the support" : "above the resistance"}, then back inside the range.`,
                },
                { key: `rejection:${input.tf}:${input.bars[i].time}`, text: `${side === "long" ? "Bull" : "Bear"} bar closing in its ${side === "long" ? "upper" : "lower"} ${Math.round(100 - 100 * c.minCloseLocation)}%.` },
                ...(divergence ? [{ key: `rsi:${input.tf}:${input.bars[i].time}`, text: `RSI divergence: ${side === "long" ? "lower low with a higher RSI" : "higher high with a lower RSI"}.` }] : []),
              ],
              invalidation: `A close back ${side === "long" ? "below the false breakout's low" : "above the false breakout's high"} (the stop): the breakout was real after all.`,
              explanation: `Range false breakout on ${input.tf}: price closed ${side === "long" ? "below the support" : "above the resistance"} and came straight back inside; trapped breakout traders fuel the move to the other side of the range.`,
              sources: [...MEAN_REVERSION_SOURCES, "Lien: Filtering False Breakouts", "Brooks: most breakout attempts from a trading range fail"],
              zone: { low: fb.support, high: fb.resistance, label: `Range ${input.tf}` },
              management: rangeManagement(bar.close + input.spread, fb.low - (input.spread + c.stopBufferAtr * atr), (fb.support + fb.resistance) / 2),
            },
            input,
          );
          if (cand) {
            candidates.push(cand);
            continue;
          }
        }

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
            management: rangeManagement(fill, stop, mean),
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

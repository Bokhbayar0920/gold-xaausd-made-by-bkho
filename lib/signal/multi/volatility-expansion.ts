/**
 * Volatility expansion: a squeeze followed by a confirmed directional breakout. Murphy ch. 9
 * (Bollinger Bands: unusually narrow bands precede a sharp move; ATR as the volatility measure),
 * Brooks (breakouts: a strong trend bar closing near its extreme beyond prior highs; a breakout is
 * more likely real when the next bar follows through; the spike's measured move as the target).
 *
 * ATR expansion alone never makes a BUY or SELL: direction comes from the close and the structure
 * break. For a LONG (short = mirror image), closed bars only:
 *   Squeeze      the Bollinger bandwidth was in its lowest 20% (of the last 100 bars) within the
 *                12 bars before the expansion bar.
 *   Expansion e  a bar whose range is 1.5–4× the previous ATR (beyond 4×: an isolated shock, not
 *                a breakout), body ≥ 60% of its range, close in its top 25%, closing above the
 *                highest high of the 20 bars before it.
 *   Follow-      the next bar (configurable) also closes above that breakout level: a genuine
 *   through      expansion, not a one-bar spike. The setup triggers on that bar's close.
 *   Levels       volatility-adjusted stop: 1.5 ATR below the trigger close (plus spread); target:
 *                the spike's measured move (Brooks: from the expansion bar's open to the trigger
 *                close, projected again from the trigger close).
 */
import { VOLATILITY_CONFIG } from "./config";
import { bodySize, barRange, closeLocation } from "./context";
import { SIDES, candidateFrom, type ModuleResult, type ScanInput, type StrategyModule } from "./setup";
import type { Candidate, Zone } from "./types";

export const VOLATILITY_SOURCES = [
  "Murphy ch. 9: Bollinger Band squeeze, ATR",
  "Brooks: breakout bars and follow-through",
  "Brooks: spike measured move",
];

export const volatilityExpansionModule: StrategyModule = {
  id: "volatility-expansion",
  scan(input: ScanInput): ModuleResult {
    const c = VOLATILITY_CONFIG;
    const candidates: Candidate[] = [];
    const zones: Zone[] = [];
    const last = input.closed - 1;
    const bwPct = input.regime.bwPct;
    const squeezedBefore = (e: number) => {
      for (let k = Math.max(0, e - c.compressionBars); k < e; k++) if (bwPct[k] <= c.compressionPct) return true;
      return false;
    };
    for (const side of SIDES) {
      const x = input.pair[side];
      const b = x.b;
      for (let e = Math.max(c.breakoutBars + 1, input.from - c.confirmBars); e <= last - c.confirmBars; e++) {
        const prevAtr = x.atr[e - 1];
        if (!(prevAtr > 0)) continue;
        const bar = b[e];
        const r = barRange(bar);
        if (!(r >= c.minRangeAtr * prevAtr && r <= c.maxRangeAtr * prevAtr)) continue;
        if (!(bar.close > bar.open && bodySize(bar) >= c.minBodyShare * r && closeLocation(bar) >= c.minCloseLocation)) continue;
        let level = -Infinity;
        for (let k = e - c.breakoutBars; k < e; k++) level = Math.max(level, b[k].high);
        if (!(bar.close > level)) continue;
        if (!squeezedBefore(e)) continue;
        let held = true;
        for (let k = e + 1; k <= e + c.confirmBars; k++) if (!(b[k].close > level)) held = false;
        if (!held) continue;
        const t = e + c.confirmBars;
        if (t < input.from) continue;
        const atr = x.atr[t];
        if (!(atr > 0)) continue;
        const close = b[t].close;
        const cand = candidateFrom(
          {
            strategy: "volatility-expansion",
            variant: "expansion",
            side,
            i: t,
            stopAnchor: close - c.stopAtr * atr,
            stopBufferAtr: 0,
            target: close + (close - bar.open),
            confirmations: [
              { key: `squeeze:${input.tf}:${input.bars[e].time}`, text: `Bollinger bandwidth was in its lowest ${c.compressionPct}% within the ${c.compressionBars} bars before.` },
              { key: `expansion:${input.tf}:${side}:${input.bars[e].time}`, text: `Expansion bar ${(r / prevAtr).toFixed(1)}× ATR closed beyond the ${c.breakoutBars}-bar ${side === "long" ? "high" : "low"}.` },
              ...(c.confirmBars > 0 ? [{ key: `follow-through:${input.tf}:${input.bars[t].time}`, text: `${c.confirmBars === 1 ? "The next bar" : `${c.confirmBars} bars`} held beyond the breakout level.` }] : []),
            ],
            invalidation: `A close back ${side === "long" ? "below" : "above"} the ${c.breakoutBars}-bar breakout level, or the ${c.stopAtr} ATR stop.`,
            explanation: `Volatility expansion on ${input.tf} out of a squeeze, confirmed by follow-through; volatility-adjusted stop, spike measured-move target.`,
            sources: VOLATILITY_SOURCES,
            zone: { low: level, high: level, label: `Breakout level ${input.tf}` },
            management: { breakEvenAtR: 1, trailAtr: c.stopAtr },
          },
          input,
        );
        if (cand) candidates.push(cand);
      }
    }

    // Squeeze state at the last closed bar, for the dashboard.
    if (last > c.compressionBars) {
      const squeezed = squeezedBefore(last + 1);
      if (squeezed) {
        let hi = -Infinity;
        let lo = Infinity;
        for (let k = last - c.compressionBars + 1; k <= last; k++) {
          hi = Math.max(hi, input.bars[k].high);
          lo = Math.min(lo, input.bars[k].low);
        }
        const ratio = input.regime.atrRatio[last];
        zones.push({
          strategy: "volatility-expansion",
          tf: input.tf,
          kind: "compression",
          side: null,
          low: Math.round(lo * 100) / 100,
          high: Math.round(hi * 100) / 100,
          state: ratio >= 1.2 ? "expanding" : "compressed",
          since: input.bars[last].time,
          label: `Squeeze ${input.tf}`,
        });
      }
    }
    return { candidates, zones };
  },
};

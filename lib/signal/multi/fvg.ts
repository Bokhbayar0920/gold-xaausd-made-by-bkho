/**
 * Fair Value Gap (FVG). SUPPLEMENTARY: an SMC ("smart money concepts") idea, not from the four
 * books. Its closest book relatives are Murphy's and Bulkowski's breakaway/measuring gaps (Murphy
 * ch. 4, Bulkowski ch. 23) and Brooks' "measuring gaps" between a breakout bar's neighbours, which
 * Brooks reads as signs of strength that later act as support.
 *
 * Rule for a BULLISH gap (bearish = the same on the mirror image), on closed bars only:
 *   Formation at bar j    low[j] > high[j−2]: the zone (high[j−2], low[j]) was never traded, and
 *                         bar j−1 is a bull displacement candle (body ≥ 0.8 ATR). The gap must be
 *                         at least 0.25 ATR tall.
 *   Life of the gap       untouched → partially mitigated (a bar's low enters the zone) → fully
 *                         mitigated (a low reaches its bottom) / invalidated (a close more than
 *                         0.1 ATR below its bottom) / expired (60 bars).
 *   Trigger at bar k > j  price returns into the zone (low ≤ top) and the bar closes back above
 *                         the bottom, in the upper half of its range (the gap held); with the
 *                         higher chart's 50-EMA rising and its close above it (continuation).
 *                         One signal per gap, ever.
 *   Levels                entry = close + spread; stop below the zone's bottom and the bar's low
 *                         (spread + 0.1 ATR); target = the highest high since the gap formed (the
 *                         impulse's extreme: Brooks, a pullback in a trend tests the extreme).
 *                         No stretched target: if it doesn't pay 2:1, the setup is dropped.
 */
import { TIMEFRAME_SECONDS } from "../../candles";
import { FVG_CONFIG } from "./config";
import { closeLocation, lastClosedIndex } from "./context";
import { SIDES, candidateFrom, type ModuleResult, type ScanInput, type StrategyModule } from "./setup";
import type { Candidate, Zone } from "./types";

export const FVG_SOURCES = ["Supplementary (SMC): Fair Value Gap", "Murphy ch. 4 and Bulkowski ch. 23: price gaps as support", "Brooks: measuring gaps, pullbacks test the extreme"];

type GapState = "untouched" | "partially mitigated" | "fully mitigated" | "invalidated" | "expired" | "used";

/** The higher chart points up at a moment (side space): its 50-EMA rising and its close above it. */
export function htfAligned(input: ScanInput, side: "long" | "short", atSec: number): boolean | null {
  const h = input.htf;
  if (!h) return null;
  const x = h.pair[side];
  const j = Math.min(lastClosedIndex(h.bars, TIMEFRAME_SECONDS[h.tf], atSec), h.closed - 1);
  if (j < 5 || !Number.isFinite(x.ema50[j]) || !Number.isFinite(x.ema50[j - 5])) return null;
  return x.ema50[j] > x.ema50[j - 5] && x.b[j].close > x.ema50[j];
}

export const fvgModule: StrategyModule = {
  id: "fvg",
  scan(input: ScanInput): ModuleResult {
    const c = FVG_CONFIG;
    const candidates: Candidate[] = [];
    const zones: Zone[] = [];
    const period = TIMEFRAME_SECONDS[input.tf];
    for (const side of SIDES) {
      const x = input.pair[side];
      const b = x.b;
      const last = input.closed - 1;
      for (let j = Math.max(2, input.from - c.maxAgeBars); j <= last; j++) {
        const atr = x.atr[j];
        if (!(atr > 0)) continue;
        const bottom = b[j - 2].high;
        const top = b[j].low;
        const mid = b[j - 1];
        if (!(top - bottom >= c.minGapAtr * atr)) continue;
        if (!(mid.close > mid.open && mid.close - mid.open >= c.minDisplacementAtr * (x.atr[j - 1] || atr))) continue;

        let state: GapState = "untouched";
        let stateSince = j;
        let extreme = b[j].high;
        for (let k = j + 1; k <= Math.min(last, j + c.maxAgeBars); k++) {
          const bar = b[k];
          if (bar.close < bottom - c.invalidateAtr * x.atr[k]) {
            state = "invalidated";
            stateSince = k;
            break;
          }
          if (bar.low <= top) {
            const held = bar.close > bottom && closeLocation(bar) >= c.minCloseLocation;
            if (held && k >= input.from) {
              const closeSec = input.bars[k].time + period;
              const htf = htfAligned(input, side, closeSec);
              const regime = input.regime.regime[k];
              const htfOk = !c.requireHtf || htf === true;
              if (htfOk && extreme > bar.close) {
                const cand = candidateFrom(
                  {
                    strategy: "fvg",
                    variant: regime === "breakout" ? "retest" : "continuation",
                    side,
                    i: k,
                    stopAnchor: Math.min(bottom, bar.low),
                    stopBufferAtr: c.stopBufferAtr,
                    target: extreme,
                    confirmations: [
                      { key: `fvg-zone:${input.tf}:${side}:${input.bars[j].time}`, text: `Price returned into an untraded gap (${(((top - bottom) / atr)).toFixed(2)} ATR tall) and closed back beyond it.` },
                      { key: `fvg-displacement:${input.tf}:${side}:${input.bars[j - 1].time}`, text: "The gap was left by a strong displacement candle." },
                      ...(htf ? [{ key: `htf-trend:${input.htf!.tf}:${side}`, text: `${input.htf!.tf} trend agrees (50-EMA ${side === "long" ? "rising, close above" : "falling, close below"}).` }] : []),
                    ],
                    invalidation: `A close beyond the gap's far edge (${side === "long" ? "below" : "above"} it) means the imbalance failed.`,
                    explanation: `${side === "long" ? "Bullish" : "Bearish"} fair value gap on ${input.tf} retested and held; target the impulse's extreme.`,
                    sources: FVG_SOURCES,
                    zone: { low: bottom, high: top, label: `FVG ${input.tf}` },
                  },
                  input,
                );
                if (cand) {
                  candidates.push(cand);
                  state = "used";
                  stateSince = k;
                  break;
                }
              }
            }
            if (bar.low <= bottom) {
              state = "fully mitigated";
              stateSince = k;
              break;
            }
            if (state === "untouched") {
              state = "partially mitigated";
              stateSince = k;
            }
          }
          extreme = Math.max(extreme, bar.high);
        }
        if (j + c.maxAgeBars < last && (state === "untouched" || state === "partially mitigated")) state = "expired";
        if (state === "untouched" || state === "partially mitigated") {
          const real = (v: number) => (side === "long" ? v : -v);
          const [lo, hi] = [real(bottom), real(top)].sort((p, q) => p - q);
          zones.push({
            strategy: "fvg",
            tf: input.tf,
            kind: "fvg",
            side,
            low: Math.round(lo * 100) / 100,
            high: Math.round(hi * 100) / 100,
            state,
            since: input.bars[stateSince].time,
            label: `${side === "long" ? "Bullish" : "Bearish"} FVG ${input.tf}`,
          });
        }
      }
    }
    return { candidates, zones: zones.slice(-8) };
  },
};

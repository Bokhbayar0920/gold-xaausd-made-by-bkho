// Deep Research Engine, module Microstructure (descriptive). The data has a per-bar `spread` field and nothing else: no ticks in the
// development period, no depth, no fills or slippage. Spread 0 means "not recorded" (feed.spreadUsd), so it is missing, never zero cost.
// The spread is a QUOTED spread, not a realised one (Harris ch. 13 pdf p. 58) and, for OTC gold, set by the dealer, not an order book.
import { num, type Prepared } from "./context.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const MICRO_WINDOW = 500;

export const MICRO_CONVENTIONS: Convention[] = [
  { name: "Quoted spread as a level, as a share of ATR, and against its trailing median", source: "Bid-Ask Spread; Harris ch. 4 pdf p. 28 (definition), ch. 14 pdf p. 59 (spread as the price of immediacy; adverse selection, volatility and activity as determinants), ch. 13 pdf p. 58 (quoted vs realised); Transaction Costs. The vault: any XAUUSD spread numbers must come from elsewhere", tag: "Opinion · descriptive", evidence: "none in the source", use: "descriptive label only" },
];

export interface MicroFacts {
  tf: string;
  spreadRecorded: boolean;
  /** In the symbol's own price units (USD per ounce for gold). */
  spread: number | null;
  spreadToAtr: number | null;
  /** Share of the trailing window's bars with a recorded spread. */
  recordedShareTrailing: { value: number; window: number };
  /** Current spread divided by the median of the recorded spreads in the trailing window. */
  spreadToTrailingMedian: number | null;
}

export function microAt(p: Prepared, i: number): ModuleResult<MicroFacts> {
  const sp = p.s.spreadUsd;
  const lo = Math.max(0, i - MICRO_WINDOW + 1);
  const rec: number[] = [];
  for (let k = lo; k <= i; k++) if (sp[k] > 0) rec.push(sp[k]);
  rec.sort((a, b) => a - b);
  const median = rec.length ? (rec.length % 2 ? rec[(rec.length - 1) / 2] : (rec[rec.length / 2 - 1] + rec[rec.length / 2]) / 2) : null;
  const recorded = sp[i] > 0;
  const a = p.atr14[i];
  const missing = ["ticks, depth, fills, slippage and realised spread: not in the development data"];
  if (!recorded) missing.unshift("spread: not recorded for this bar (0 means not recorded)");
  return {
    module: "microstructure",
    asOfUtc: iso(p.s.candles[i].time + p.periodSec),
    status: recorded ? "partial" : "missing",
    facts: {
      tf: p.s.tf,
      spreadRecorded: recorded,
      spread: recorded ? num(sp[i], 8) : null,
      spreadToAtr: recorded && a > 0 ? num(sp[i] / a, 4) : null,
      recordedShareTrailing: { value: num((i - lo + 1) > 0 ? rec.length / (i - lo + 1) : 0, 4) as number, window: i - lo + 1 },
      spreadToTrailingMedian: recorded && median ? num(sp[i] / median, 4) : null,
    },
    missing,
    caveats: ["a per-bar quoted spread from a demo server: not a cost series, not a realised spread, and not representative of a retail account"],
    conventions: MICRO_CONVENTIONS,
  };
}

/** Descriptive census of a whole development series (counts only). */
export function spreadCensus(p: Prepared): { byYear: Record<string, { bars: number; recorded: number; recordedShare: number; median: number | null }>; byUtcHour: Record<string, { recorded: number; median: number | null }> } {
  const byYear: Record<string, number[]> = {};
  const barsYear: Record<string, number> = {};
  const byHour: Record<string, number[]> = {};
  const med = (xs: number[]) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  p.s.candles.forEach((c, i) => {
    const d = new Date(c.time * 1000);
    const y = String(d.getUTCFullYear());
    barsYear[y] = (barsYear[y] ?? 0) + 1;
    if (p.s.spreadUsd[i] > 0) {
      (byYear[y] ??= []).push(p.s.spreadUsd[i]);
      if (p.periodSec <= 3600) (byHour[String(d.getUTCHours()).padStart(2, "0")] ??= []).push(p.s.spreadUsd[i]);
    }
  });
  return {
    byYear: Object.fromEntries(Object.keys(barsYear).sort().map((y) => [y, { bars: barsYear[y], recorded: byYear[y]?.length ?? 0, recordedShare: Math.round(((byYear[y]?.length ?? 0) / barsYear[y]) * 1e4) / 1e4, median: num(med(byYear[y] ?? []) ?? NaN, 8) }])),
    byUtcHour: Object.fromEntries(Object.keys(byHour).sort().map((h) => [h, { recorded: byHour[h].length, median: num(med(byHour[h]) ?? NaN, 8) }])),
  };
}

// Deep Research Engine, module Intermarket (descriptive). Co-movement FACTS between XAUUSD and an admitted second series (XAGUSD),
// joined on identical bar times and computed from trailing windows only. The vault (Intermarket Analysis; Donnelly ch. 8, Lien ch. 6)
// says correlations are unstable, depend on the window, and that a shared USD leg creates apparent correlation among USD-quoted series;
// so the module reports each correlation with its window and pair count, the same statistic for the PREVIOUS window, and the caveats.
// Not available (and not invented): the dollar index (ALFRED terms withheld), EURUSD/GBPUSD/USDJPY (clock unvalidated), SPX, VIX, oil, US2Y.
import { indexAsOf, num, type Prepared } from "./context.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const INTERMARKET_WINDOWS = [20, 60, 250] as const;

export const INTERMARKET_CONVENTIONS: Convention[] = [
  { name: "Trailing log-return correlation over 20/60/250 bars, with the previous window's value", source: "Intermarket Analysis; Murphy ch. 17 pdf pp. 376-388 (links 'always present'; correlation weight), Donnelly ch. 8 pdf p. 166 ('correlations are inherently unstable'), Lien ch. 6 pp. 76-78 (window-dependent, even sign changes; computed on weekly last prices)", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
  { name: "Gold/silver price ratio", source: "Intermarket Analysis (relative strength as a ratio of two prices, Murphy ch. 17 pdf pp. 381-386; descriptive); metals are said to move together (Lien ch. 10 p. 182: gold 'a solid indicator of the overall picture in the metals markets')", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
];

export interface CorrFact {
  window: number;
  pairs: number;
  /** Pearson correlation of per-bar log returns over the last `window` bars (null when fewer than 15 valid pairs). */
  corr: number | null;
  /** The same statistic over the window before it (bars [t-2w, t-w)). */
  previousWindowCorr: number | null;
  previousPairs: number;
}

export interface IntermarketFacts {
  pairTf: string;
  base: string;
  other: string;
  /** Number of bar times both series share up to the as-of bar. */
  commonBars: number;
  ratio: { baseOverOther: number | null };
  correlations: CorrFact[];
}

/** Indices of bars with identical open times in both series, up to each series' as-of index. */
export function commonIndices(a: Prepared, b: Prepared, ia: number, ib: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  while (x <= ia && y <= ib) {
    const ta = a.s.candles[x].time;
    const tb = b.s.candles[y].time;
    if (ta === tb) {
      out.push([x, y]);
      x++;
      y++;
    } else if (ta < tb) x++;
    else y++;
  }
  return out;
}

export const pearson = (xs: number[], ys: number[]): number | null => {
  const n = xs.length;
  if (n < 15) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let k = 0; k < n; k++) {
    sxy += (xs[k] - mx) * (ys[k] - my);
    sxx += (xs[k] - mx) ** 2;
    syy += (ys[k] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
};

/** Log-return pairs for consecutive common bars that are also consecutive in BOTH series (a hole in either breaks the pair). */
export function returnPairs(a: Prepared, b: Prepared, common: Array<[number, number]>, from: number, to: number): [number[], number[]] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let k = Math.max(1, from); k < to; k++) {
    const [pa, pb] = common[k - 1];
    const [ca, cb] = common[k];
    if (ca !== pa + 1 || cb !== pb + 1) continue;
    const ra = Math.log(a.closes[ca] / a.closes[pa]);
    const rb = Math.log(b.closes[cb] / b.closes[pb]);
    if (Number.isFinite(ra) && Number.isFinite(rb)) {
      xs.push(ra);
      ys.push(rb);
    }
  }
  return [xs, ys];
}

export function intermarketAt(base: Prepared, other: Prepared, asOfEpoch: number): ModuleResult<IntermarketFacts> {
  if (base.s.tf !== other.s.tf) throw new Error("intermarketAt: both series must be on the same timeframe");
  const ia = indexAsOf(base.s, asOfEpoch);
  const ib = indexAsOf(other.s, asOfEpoch);
  const missing = [
    "dollar index: ALFRED terms not cleared (withheld)",
    "EURUSD, GBPUSD, USDJPY: broker clock unvalidated (docs/research/deep-research-engine-architecture.md sections 9-10)",
    "SPX, VIX, oil, US2Y, breakevens: not in the data",
  ];
  const caveats = ["XAUUSD and XAGUSD are both USD-quoted: a shared dollar leg can create apparent co-movement (Lien ch. 6)", "correlations are window-dependent and unstable (Donnelly ch. 8, Lien ch. 6); reported, not interpreted", "both series are bid-side bars from the same demo server"];
  if (ia < 0 || ib < 0) {
    return { module: "intermarket", asOfUtc: iso(asOfEpoch), status: "missing", facts: { pairTf: base.s.tf, base: base.s.symbol, other: other.s.symbol, commonBars: 0, ratio: { baseOverOther: null }, correlations: [] }, missing: ["no closed bar in one of the series at the as-of time", ...missing], caveats, conventions: INTERMARKET_CONVENTIONS };
  }
  const common = commonIndices(base, other, ia, ib);
  const correlations: CorrFact[] = INTERMARKET_WINDOWS.map((w) => {
    const end = common.length;
    const [x, y] = returnPairs(base, other, common, end - w, end);
    const [px, py] = returnPairs(base, other, common, end - 2 * w, end - w);
    return { window: w, pairs: x.length, corr: num(pearson(x, y) ?? NaN, 4), previousWindowCorr: num(pearson(px, py) ?? NaN, 4), previousPairs: px.length };
  });
  const last = common[common.length - 1];
  const ratio = last && other.closes[last[1]] > 0 && base.s.candles[last[0]].time === base.s.candles[ia].time ? base.closes[last[0]] / other.closes[last[1]] : null;
  return {
    module: "intermarket",
    asOfUtc: iso(asOfEpoch),
    status: "partial",
    facts: { pairTf: base.s.tf, base: base.s.symbol, other: other.s.symbol, commonBars: common.length, ratio: { baseOverOther: num(ratio ?? NaN, 4) }, correlations },
    missing,
    caveats,
    conventions: INTERMARKET_CONVENTIONS,
  };
}

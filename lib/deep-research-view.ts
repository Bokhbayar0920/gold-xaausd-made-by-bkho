/**
 * View model of the Deep Research Analysis page: turns the fixed display copy (lib/deep-research-data.json, a projection of
 * the committed P4 report) into rows and sentences. It computes no market statistic: every number is copied from the report
 * and only rounded for display. A value the report does not hold is shown as missing, never filled in.
 */
import type { DeepAnchor, DeepConflict, DeepKnowledgeConflict, DeepResearchData, DeepSection } from "./deep-research-types";

export const TFS = ["M15", "M30", "H1", "H4", "D1", "W1"] as const;
export const PAIR_TFS = ["H1", "H4", "D1"] as const;
export const DEFAULT_ASOF = "2019-12-31T19:00:00Z";

export const MODULES = ["technical", "regime", "volume", "microstructure", "intermarket", "fundamental", "sentiment", "quantitative"] as const;
export type ModuleKey = (typeof MODULES)[number];

export const MODULE_TITLE: Record<ModuleKey, string> = {
  technical: "Technical", regime: "Regime", volume: "Volume", microstructure: "Microstructure",
  intermarket: "Intermarket", fundamental: "Fundamental", sentiment: "Sentiment", quantitative: "Quantitative",
};
export const MODULE_BLURB: Record<ModuleKey, string> = {
  technical: "Formula values of closed XAUUSD bars on six timeframes. A formula value is not a forecast.",
  regime: "Descriptive labels: trend strength band, volatility rank, session, spread and clock caveats.",
  volume: "Broker tick counts of a demo server. This is not traded volume.",
  microstructure: "The quoted spread of each bar. It is not a cost series and not a realised spread.",
  intermarket: "XAUUSD against XAGUSD only. Other markets are listed as missing.",
  fundamental: "Economic series from ALFRED. Withheld while the FRED terms are not cleared.",
  sentiment: "COMEX gold managed-money positioning. It is not retail XAUUSD sentiment.",
  quantitative: "Sample coverage and the uncertainty of the correlations. Approximations, not a bootstrap.",
};

export const STATUS_LABEL: Record<string, string> = { ok: "ok", partial: "partial", missing: "missing", "withheld-terms": "withheld (terms)" };
export const STATUS_HELP: Record<string, string> = {
  ok: "every item of the module could be computed",
  partial: "some items are computed and some are missing; see Missing",
  missing: "nothing could be computed at this time",
  "withheld-terms": "the source exists but its terms are not cleared, so no value was read",
};
/** Colours carry no market meaning here (no green or red): status colours only. */
export const STATUS_CLASS: Record<string, string> = {
  ok: "border-line-strong text-fg-2",
  partial: "border-risk/60 text-risk",
  missing: "border-serious/60 text-serious",
  "withheld-terms": "border-info/60 text-info",
};

/** The page offers only the report's own anchors: ?asof=<index>. Anything else falls back to the default anchor. */
export function parseAnchorIndex(raw: string | string[] | undefined, data: Pick<DeepResearchData, "anchors">): number {
  const fallback = Math.max(0, data.anchors.findIndex((a) => a.asOfUtc === DEFAULT_ASOF));
  if (typeof raw !== "string" || !/^(0|[1-9]\d?)$/.test(raw)) return fallback;
  const i = Number(raw);
  return i < data.anchors.length ? i : fallback;
}

/** Anchors in time order, each with its index in the report (the value of ?asof=). */
export function orderedAnchors(data: Pick<DeepResearchData, "anchors">): { index: number; anchor: DeepAnchor }[] {
  return data.anchors.map((anchor, index) => ({ index, anchor })).sort((a, b) => Date.parse(a.anchor.asOfUtc) - Date.parse(b.anchor.asOfUtc));
}

export const utc = (iso: string | null | undefined): string => (iso ? iso.replace("T", " ").replace(/(:\d\d)?(\.000)?Z$/, "") + " UTC" : "unknown");
export const day = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : "unknown");

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const get = (o: unknown, ...path: string[]): unknown => path.reduce<unknown>((x, k) => (isRec(x) ? x[k] : undefined), o);
const n = (v: unknown, d: number): string | null => (typeof v === "number" && Number.isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }).replace("-", "\u2212") : null);
const int = (v: unknown): string | null => (typeof v === "number" && Number.isFinite(v) ? v.toLocaleString("en-US") : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const yn = (v: unknown): string | null => (v === true ? "yes" : v === false ? "no" : null);
const join = (parts: (string | null)[], sep: string): string | null => (parts.every((p) => p === null) ? null : parts.map((p) => p ?? "n/a").join(sep));
/** "a (b)", or null when neither is known. */
const withN = (a: string | null, b: string | null): string | null => (a === null && b === null ? null : `${a ?? "n/a"} (${b ?? "n/a"})`);

export interface Cell { text: string; absent: boolean }
export interface TfTable {
  columns: string[];
  rows: { label: string; cells: Cell[] }[];
  statuses: Record<string, DeepSection["status"]>;
  /** Why a timeframe has no (or only part of the) result: the module's own missing texts, by timeframe. */
  notes: { tf: string; text: string }[];
  caveats: string[];
  sources: { id: string; registryStatus: string }[];
}

type Def = { label: string; of: (facts: Record<string, unknown>) => string | null };

function tfTable(sections: Record<string, DeepSection>, columns: readonly string[], defs: Def[]): TfTable {
  const statuses: TfTable["statuses"] = {};
  const notes: TfTable["notes"] = [];
  const caveats = new Set<string>();
  const sources = new Map<string, string>();
  for (const tf of columns) {
    const s = sections[tf];
    if (!s) continue;
    statuses[tf] = s.status;
    for (const m of s.missing) notes.push({ tf, text: m });
    for (const c of s.caveats) caveats.add(c);
    for (const r of s.sources) sources.set(r.id, r.registryStatus);
  }
  return {
    columns: [...columns],
    statuses,
    notes,
    caveats: [...caveats],
    sources: [...sources].map(([id, registryStatus]) => ({ id, registryStatus })),
    rows: defs.map((d) => ({
      label: d.label,
      cells: columns.map((tf) => {
        const s = sections[tf];
        if (!s || s.status === "missing" || !s.facts) return { text: "missing", absent: true };
        const v = d.of(s.facts);
        return v === null ? { text: "n/a", absent: true } : { text: v, absent: false };
      }),
    })),
  };
}

export function technicalTable(a: DeepAnchor): TfTable {
  return tfTable(a.technical, TFS, [
    { label: "Latest closed bar (UTC)", of: (f) => { const c = str(f.barCloseUtc); return c ? utc(c) : null; } },
    { label: "EMA20 \u2212 EMA50, in ATR", of: (f) => n(f.ema20MinusEma50InAtr, 2) },
    { label: "Close \u2212 EMA50, in ATR", of: (f) => n(f.closeMinusEma50InAtr, 2) },
    { label: "RSI(14)", of: (f) => n(f.rsi14, 1) },
    { label: "Stochastic %K(14)", of: (f) => n(f.stochK14, 1) },
    { label: "ROC(10), %", of: (f) => n(f.roc10Pct, 2) },
    { label: "Bollinger %b", of: (f) => n(f.bollPctB, 2) },
    { label: "Bollinger bandwidth", of: (f) => n(f.bollBandwidth, 4) },
    { label: "ADX(14)", of: (f) => n(f.adx14, 1) },
    { label: "+DI(14) / \u2212DI(14)", of: (f) => join([n(f.plusDi14, 1), n(f.minusDi14, 1)], " / ") },
    { label: "ATR(14), % of close", of: (f) => n(f.atrPctOfClose, 3) },
    { label: "Return over 1 / 5 / 20 bars, %", of: (f) => join([n(get(f, "trailingReturnPct", "bars1"), 2), n(get(f, "trailingReturnPct", "bars5"), 2), n(get(f, "trailingReturnPct", "bars20"), 2)], " / ") },
    { label: "Swing highs / lows", of: (f) => join([str(get(f, "structure", "highs")), str(get(f, "structure", "lows"))], " / ") },
    { label: "Holes in the last 50 bars", of: (f) => int(f.holesInLast50Bars) },
  ]);
}

export function regimeTable(a: DeepAnchor): TfTable {
  return tfTable(a.regime, TFS, [
    { label: "ADX band", of: (f) => str(get(f, "trend", "band")) },
    { label: "DI side", of: (f) => str(get(f, "trend", "diDirection")) },
    { label: "Volatility percentile (bars in window)", of: (f) => withN(n(get(f, "volatilityPercentile", "value"), 1), int(get(f, "volatilityPercentile", "values"))) },
    { label: "Session (UTC bar)", of: (f) => { const names = get(f, "session", "names"); return Array.isArray(names) ? (names.length ? names.join(", ") : "none") : null; } },
    { label: "Spread recorded / above half ATR", of: (f) => join([yn(get(f, "spread", "recorded")), yn(get(f, "spread", "aboveHalfAtr"))], " / ") },
    { label: "News regime", of: (f) => { const s = str(get(f, "news", "status")); return s === "unknown" ? "unknown (no historical calendar)" : s; } },
    { label: "Clock uncertain by up to 1 h", of: (f) => yn(get(f, "clock", "uncertainByUpTo1Hour")) },
  ]);
}

export function volumeTable(a: DeepAnchor): TfTable {
  return tfTable(a.volume, TFS, [
    { label: "Tick count of the bar", of: (f) => (f.tickVolumeRecorded === false ? "not recorded" : int(f.tickVolume)) },
    { label: "Relative to the previous 20 bars", of: (f) => n(f.relativeToPrev20, 2) },
    { label: "Up-bar share of tick count (20 bars)", of: (f) => n(f.upVolumeShare20, 3) },
    { label: "Signed tick sum (20 bars)", of: (f) => int(f.signedTickSum20) },
    { label: "Corr(|price change|, tick count), 100 bars (n)", of: (f) => withN(n(get(f, "corrAbsChangeTickVolume100", "value"), 2), int(get(f, "corrAbsChangeTickVolume100", "n"))) },
  ]);
}

export function microstructureTable(a: DeepAnchor): TfTable {
  return tfTable(a.microstructure, TFS, [
    { label: "Spread recorded", of: (f) => yn(f.spreadRecorded) },
    { label: "Spread, in ATR", of: (f) => n(f.spreadToAtr, 3) },
    { label: "Spread vs trailing median", of: (f) => n(f.spreadToTrailingMedian, 2) },
    { label: "Share of recorded spreads (window)", of: (f) => withN(n(get(f, "recordedShareTrailing", "value"), 2), int(get(f, "recordedShareTrailing", "window"))) },
  ]);
}

export interface PairBlock {
  tf: string;
  status: DeepSection["status"] | "missing";
  commonBars: string | null;
  ratio: string | null;
  correlations: { window: string; corr: string; previous: string; pairs: string }[];
}
export function intermarketBlocks(a: DeepAnchor): { blocks: PairBlock[]; missing: string[]; caveats: string[]; sources: { id: string; registryStatus: string }[] } {
  const missing = new Set<string>(), caveats = new Set<string>(), sources = new Map<string, string>();
  const blocks = PAIR_TFS.map((tf): PairBlock => {
    const s = a.intermarket[tf];
    if (!s) return { tf, status: "missing", commonBars: null, ratio: null, correlations: [] };
    s.missing.forEach((m) => missing.add(m)); s.caveats.forEach((c) => caveats.add(c)); s.sources.forEach((r) => sources.set(r.id, r.registryStatus));
    const f = s.facts ?? {};
    const corr = Array.isArray(f.correlations) ? f.correlations : [];
    return {
      tf, status: s.status, commonBars: int(f.commonBars), ratio: n(get(f, "ratio", "baseOverOther"), 2),
      correlations: corr.map((c) => ({ window: int(get(c, "window")) ?? "n/a", corr: n(get(c, "corr"), 3) ?? "n/a", previous: n(get(c, "previousWindowCorr"), 3) ?? "n/a", pairs: int(get(c, "pairs")) ?? "n/a" })),
    };
  });
  return { blocks, missing: [...missing], caveats: [...caveats], sources: [...sources].map(([id, registryStatus]) => ({ id, registryStatus })) };
}

export interface SimpleView { status: DeepSection["status"]; rows: { label: string; value: string }[]; missing: string[]; caveats: string[]; sources: { id: string; registryStatus: string }[]; flag: string | null }

export function fundamentalView(a: DeepAnchor): SimpleView {
  const s = a.fundamental;
  const cleared = s.facts ? yn(s.facts.termsCleared) : null;
  return {
    status: s.status, missing: s.missing, caveats: s.caveats, sources: s.sources, flag: s.status === "withheld-terms" ? "No value was read: the FRED terms are not cleared." : null,
    rows: [{ label: "FRED terms cleared", value: cleared ?? "unknown" }, { label: "Series shown", value: s.status === "withheld-terms" ? "none (withheld)" : "n/a" }],
  };
}

export function sentimentView(a: DeepAnchor): SimpleView {
  const s = a.sentiment;
  const r = s.facts && isRec(s.facts.latestReport) ? s.facts.latestReport : null;
  const stale = r?.stale === true;
  return {
    status: s.status, missing: s.missing, caveats: s.caveats, sources: s.sources,
    flag: r ? (stale ? `STALE: the latest verified report is ${n(r.ageDays, 0) ?? "?"} days old at this time.` : null) : "No verified report is available at this time.",
    rows: r
      ? [
          { label: "Report date", value: day(str(r.reportDate)) },
          { label: "Public from (UTC, conservative)", value: utc(str(r.availableAtUtc)) },
          { label: "Age at the as-of time, days", value: n(r.ageDays, 2) ?? "n/a" },
          { label: "Open interest, contracts", value: int(r.openInterest) ?? "n/a" },
          { label: "Managed money long / short / spreading", value: [int(r.managedMoneyLong), int(r.managedMoneyShort), int(r.managedMoneySpreading)].map((x) => x ?? "n/a").join(" / ") },
          { label: "Long / short / net, share of open interest", value: [n(r.longShareOfOpenInterest, 3), n(r.shortShareOfOpenInterest, 3), n(r.netShareOfOpenInterest, 3)].map((x) => x ?? "n/a").join(" / ") },
          { label: "Verified reports available", value: int(s.facts?.reportsAvailable) ?? "n/a" },
        ]
      : [{ label: "Verified reports available", value: int(s.facts?.reportsAvailable) ?? "0" }],
  };
}

export interface QuantView {
  status: DeepSection["status"];
  coverage: { tf: string; bars: string; first: string }[];
  rows: { pairTf: string; window: string; pairs: string; corr: string; lag1: string; nEff: string; interval: string }[];
  missing: string[]; caveats: string[]; sources: { id: string; registryStatus: string }[];
}
export function quantitativeView(a: DeepAnchor): QuantView {
  const s = a.quantitative;
  const cov = s.facts && isRec(s.facts.sampleCoverage) ? s.facts.sampleCoverage : {};
  const unc = s.facts && Array.isArray(s.facts.correlationUncertainty) ? s.facts.correlationUncertainty : [];
  return {
    status: s.status, missing: s.missing, caveats: s.caveats, sources: s.sources,
    coverage: TFS.filter((tf) => isRec(cov[tf])).map((tf) => ({ tf, bars: int(get(cov, tf, "barsAvailable")) ?? "n/a", first: day(str(get(cov, tf, "firstBarUtc"))) })),
    rows: unc.map((u) => {
      const iv = get(u, "interval95Approx");
      return {
        pairTf: str(get(u, "pairTf")) ?? "n/a", window: int(get(u, "window")) ?? "n/a", pairs: int(get(u, "pairs")) ?? "n/a", corr: n(get(u, "corr"), 3) ?? "n/a",
        lag1: [n(get(u, "lag1Base"), 3), n(get(u, "lag1Other"), 3)].map((x) => x ?? "n/a").join(" / "),
        nEff: n(get(u, "nEffApprox"), 1) ?? "n/a",
        interval: Array.isArray(iv) && iv.length === 2 ? `${n(iv[0], 3)} to ${n(iv[1], 3)}` : "n/a",
      };
    }),
  };
}

/** Rule ids that fired, each with what every timeframe showed. Listed, never netted. */
export interface ConflictView { id: string; rule: string; observed: { scope: string; value: string }[] }
export function conflictsView(conflicts: DeepConflict[]): ConflictView[] {
  return conflicts.map((c) => ({
    id: c.id,
    rule: c.rule,
    observed: Object.entries(c.observed).map(([scope, v]) => ({
      scope,
      value: typeof v === "string" || typeof v === "number" ? String(v) : isRec(v) ? Object.entries(v).map(([k, x]) => `${k}: ${Array.isArray(x) ? x.join(", ") : String(x)}`).join("; ") : JSON.stringify(v),
    })),
  }));
}

export function knowledgeConflictsFor(data: Pick<DeepResearchData, "knowledgeConflicts">, ids: string[]): DeepKnowledgeConflict[] {
  const wanted = new Set(ids);
  return data.knowledgeConflicts.filter((k) => wanted.has(k.id));
}

/** The anchor's missing items grouped by their text, with the modules and scopes they apply to. */
export function missingView(a: DeepAnchor): { text: string; where: string[] }[] {
  const byText = new Map<string, Set<string>>();
  for (const m of a.missing) {
    const set = byText.get(m.text) ?? new Set<string>();
    set.add(m.scopes.length ? `${m.module}: ${m.scopes.join(", ")}` : m.module);
    byText.set(m.text, set);
  }
  return [...byText].map(([text, where]) => ({ text, where: [...where] }));
}

/** A sum of days per status for one section of the census (all timeframes of a module are listed separately). */
export function censusRows(data: Pick<DeepResearchData, "census">): { key: string; days: Record<string, number> }[] {
  return Object.entries(data.census.statusDays).map(([key, days]) => ({ key, days }));
}

export const REGISTRY_LABEL: Record<string, string> = { admitted: "admitted", "withheld-terms": "withheld (terms)", excluded: "excluded", pending: "pending" };
export const REGISTRY_CLASS: Record<string, string> = {
  admitted: "border-line-strong text-fg-2",
  "withheld-terms": "border-info/60 text-info",
  excluded: "border-serious/60 text-serious",
  pending: "border-risk/60 text-risk",
};

/** One line per module for the overview: how many of its sections have each status at the chosen time. */
export function moduleSummary(a: DeepAnchor, mod: ModuleKey): { counts: Record<string, number>; total: number; perTimeframe: boolean } {
  const raw = a[mod] as DeepSection | Record<string, DeepSection>;
  const sections: DeepSection[] = "status" in raw && typeof raw.status === "string" ? [raw as DeepSection] : Object.values(raw as Record<string, DeepSection>);
  const counts: Record<string, number> = {};
  for (const s of sections) counts[s.status] = (counts[s.status] ?? 0) + 1;
  return { counts, total: sections.length, perTimeframe: sections.length > 1 };
}
export const summaryText = (s: { counts: Record<string, number>; total: number; perTimeframe: boolean }): string =>
  (["ok", "partial", "missing", "withheld-terms"] as const).filter((k) => s.counts[k]).map((k) => `${s.counts[k]} ${STATUS_LABEL[k]}`).join(" \u00b7 ") + (s.perTimeframe ? ` (of ${s.total} timeframes)` : "");

/** The labels of the integrity strip: facts about how the snapshot was built. */
export function integrityRows(a: DeepAnchor, cutUtc: string): { label: string; value: string }[] {
  const i = a.integrity;
  return [
    { label: "As-of time", value: utc(a.asOfUtc) },
    { label: "Development cut (nothing later is used)", value: utc(cutUtc) },
    { label: "As-of time is at or before the cut", value: i.asOfAtOrBeforeCut ? "yes" : "no" },
    { label: "Every bar was closed by the as-of time", value: i.everyBarClosedByAsOf ? "yes" : "no" },
    { label: "Latest closed bar used (UTC)", value: utc(i.latestBarCloseUtc) },
    { label: "Sentiment report public by the as-of time", value: i.sentimentAvailableByAsOf ? "yes" : "no" },
    { label: "Sealed reserve read", value: i.reserveRead ? "yes" : "no" },
    { label: "Revised data vintages used", value: i.revisedVintagesUsed ? "yes" : "no" },
  ];
}

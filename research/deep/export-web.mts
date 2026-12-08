// Deep Research Engine: the reviewed display copy for the web page (lib/deep-research-data.json).
// It is a PROJECTION of the committed P4 report (research/reports/deep-p4-historical-snapshots.json) and of the committed
// source registry. It re-runs nothing, reads no bars and no reserve, and adds no number: every value is copied from the report,
// and only fields on an explicit ALLOWLIST are copied, so a field added to a later report cannot reach the page unnoticed.
// Absolute price levels (close, EMAs, ATR, MACD, the raw spread) are NOT copied: the existing historical page deliberately omits
// the price scale and raw OHLC of the demo feed, and the ATR-scaled, percentage and unitless measures carry the technical state.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/deep-web/export.mts
import { sha256, normText } from "../src/meta.mts";

type Json = unknown;
type Obj = Record<string, unknown>;
const isObj = (v: Json): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Copy only the listed keys; a nested allowlist is an object, a leaf is `true`. */
export type Allow = { [key: string]: true | Allow };
export function pick(value: Json, allow: Allow): Json {
  if (Array.isArray(value)) return value.map((v) => pick(v, allow));
  if (!isObj(value)) return value;
  const out: Obj = {};
  for (const [k, rule] of Object.entries(allow)) {
    if (!(k in value)) continue;
    out[k] = rule === true ? value[k] : pick(value[k], rule);
  }
  return out;
}

/** The facts the page may show, per module. Anything not listed (close, ema20, ema50, atr14, macdLine, macdHist, spread value, refused) is dropped. */
export const FACT_ALLOW: Record<string, Allow> = {
  technical: {
    tf: true, barOpenUtc: true, barCloseUtc: true, ema20MinusEma50InAtr: true, closeMinusEma50InAtr: true, rsi14: true, stochK14: true,
    roc10Pct: true, bollPctB: true, bollBandwidth: true, adx14: true, plusDi14: true, minusDi14: true, atrPctOfClose: true,
    trailingReturnPct: { bars1: true, bars5: true, bars20: true },
    structure: { highs: true, lows: true, lastConfirmedHighUtc: true, lastConfirmedLowUtc: true }, holesInLast50Bars: true,
  },
  regime: {
    tf: true, trend: { adx14: true, band: true, diDirection: true }, volatilityPercentile: { value: true, window: true, values: true },
    session: { names: true, londonLocalHour: true, newYorkLocalHour: true, usDst: true, euDst: true },
    spread: { recorded: true, toAtr: true, aboveHalfAtr: true }, news: { status: true, reason: true }, clock: { uncertainByUpTo1Hour: true, reason: true },
  },
  volume: {
    tf: true, kind: true, tickVolume: true, tickVolumeRecorded: true, relativeToPrev20: true, upVolumeShare20: true, signedTickSum20: true,
    corrAbsChangeTickVolume100: { value: true, n: true },
  },
  microstructure: { tf: true, spreadRecorded: true, spreadToAtr: true, recordedShareTrailing: { value: true, window: true }, spreadToTrailingMedian: true },
  intermarket: {
    base: true, other: true, pairTf: true, commonBars: true, ratio: { baseOverOther: true },
    correlations: { window: true, pairs: true, corr: true, previousWindowCorr: true, previousPairs: true },
  },
  fundamental: { termsCleared: true },
  sentiment: {
    latestReport: {
      reportDate: true, availableAtUtc: true, ageDays: true, stale: true, openInterest: true, managedMoneyLong: true, managedMoneyShort: true,
      managedMoneySpreading: true, longShareOfOpenInterest: true, shortShareOfOpenInterest: true, netShareOfOpenInterest: true,
    },
    reportsAvailable: true,
  },
  quantitative: {
    sampleCoverage: { M15: { barsAvailable: true, firstBarUtc: true }, M30: { barsAvailable: true, firstBarUtc: true }, H1: { barsAvailable: true, firstBarUtc: true }, H4: { barsAvailable: true, firstBarUtc: true }, D1: { barsAvailable: true, firstBarUtc: true }, W1: { barsAvailable: true, firstBarUtc: true } },
    correlationUncertainty: { pairTf: true, window: true, pairs: true, corr: true, lag1Base: true, lag1Other: true, nEffApprox: true, interval95Approx: true },
  },
};

export const ANCHOR_WHY: Record<string, string> = {
  "2024-05-10T21:00:00Z": "the last Friday close before the 2024-05-12 cut",
  "2012-03-14T12:00:00Z": "a week whose open the broker-clock model does not explain",
  "2019-03-20T12:00:00Z": "a week where the US and EU daylight-saving calendars disagree",
  "2020-10-28T12:00:00Z": "a week where the US and EU daylight-saving calendars disagree",
  "2019-12-14T12:00:00Z": "inside the five verified CFTC reports of December 2019",
};
const whyOf = (asOfUtc: string) => ANCHOR_WHY[asOfUtc] ?? "year end: 31 December 19:00 UTC";

/** Repository paths of research output are banned from shipped files; keep the file name only. */
export function cleanText(s: string): string {
  return s.replace(/research\/(reports|data|src)\//g, "");
}
function clean(v: Json): Json {
  if (typeof v === "string") return cleanText(v);
  if (Array.isArray(v)) return v.map(clean);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [cleanText(k), clean(x)]));
  return v;
}

function section(mod: string, s: Obj): Obj {
  return {
    status: s.status,
    facts: s.facts === null || s.facts === undefined ? null : pick(s.facts, FACT_ALLOW[mod]),
    missing: s.missing ?? [],
    caveats: s.caveats ?? [],
    sources: s.sources ?? [],
  };
}
const perTf = (mod: string, byTf: Obj): Obj => Object.fromEntries(Object.entries(byTf).map(([tf, s]) => [tf, section(mod, s as Obj)]));

function sumCounts(byYear: Obj, key: "statusCounts" | "conflictCounts"): Record<string, Record<string, number> | number> {
  const out: Record<string, Record<string, number> | number> = {};
  for (const y of Object.values(byYear)) {
    const counts = (y as Obj)[key] as Record<string, number | Record<string, number>>;
    for (const [name, v] of Object.entries(counts)) {
      if (typeof v === "number") out[name] = ((out[name] as number) ?? 0) + v;
      else {
        const dst = (out[name] ??= {}) as Record<string, number>;
        for (const [st, n] of Object.entries(v)) dst[st] = (dst[st] ?? 0) + n;
      }
    }
  }
  return out;
}

export function projectForWeb(report: Obj, registry: Obj, reportText: string): Obj {
  const meta = report._meta as Obj;
  const anchors = (report.anchors as Obj[]).map((a) => {
    const s = a.snapshot as Obj;
    return {
      asOfUtc: a.asOfUtc,
      why: whyOf(a.asOfUtc as string),
      integrity: s.integrity,
      technical: perTf("technical", s.technical as Obj),
      regime: perTf("regime", s.regime as Obj),
      volume: perTf("volume", s.volume as Obj),
      microstructure: perTf("microstructure", s.microstructure as Obj),
      intermarket: perTf("intermarket", s.intermarket as Obj),
      fundamental: section("fundamental", s.fundamental as Obj),
      sentiment: section("sentiment", s.sentiment as Obj),
      quantitative: section("quantitative", s.quantitative as Obj),
      conflicts: s.conflicts,
      missing: s.missing,
      knowledgeConflictIds: s.knowledgeConflictIds,
    };
  });
  const prior = report.priorEvidence as Obj;
  const census = report.census as Obj;
  const reg = registry as Obj;
  const out: Obj = {
    meta: {
      notice: meta.notice, provenance: meta.provenance, purpose: report.purpose, cutUtc: (report.cut as Obj).utc, writtenOn: "2026-12-08",
      reportSha256: sha256(normText(reportText)), anchorCount: anchors.length,
    },
    anchors,
    conventions: Object.fromEntries(Object.entries(report.conventions as Obj).map(([k, list]) => [k, (list as Obj[]).map((c) => ({ name: c.name, source: c.source, tag: c.tag, evidence: c.evidence, use: c.use }))])),
    regimeConstants: report.regimeConstants,
    quantitativeStandards: report.quantitativeStandards,
    priorEvidence: {
      note: prior.note,
      families: (prior.families as Obj[]).map((f) => ({
        id: f.id, title: f.title, doc: f.doc, gateVerdict: f.gateVerdict, quotes: f.quotes,
        resultFiles: (f.resultFiles as string[]).map((file) => ({ file, sha256: (f.resultFileSha256 as Record<string, string>)[file] })),
      })),
      status: prior.status,
    },
    knowledgeConflicts: report.knowledgeConflicts,
    knownAbsent: report.knownAbsent,
    registry: {
      counts: reg.counts,
      sources: (reg.sources as Obj[]).map((s) => ({ id: s.id, kind: s.kind, status: s.status, reason: s.reason, modules: s.modules, caveats: s.caveats ?? [] })),
    },
    census: {
      rule: census.rule, firstDayUtc: census.firstDayUtc, lastDayUtc: census.lastDayUtc, days: census.days,
      daysWithAnyConflict: Object.values(census.byYear as Obj).reduce((n: number, y) => n + ((y as Obj).daysWithAnyConflict as number), 0),
      integrityFailures: Object.values(census.byYear as Obj).reduce((n: number, y) => n + ((y as Obj).integrityFailures as number), 0),
      statusDays: sumCounts(census.byYear as Obj, "statusCounts"),
      conflictDays: sumCounts(census.byYear as Obj, "conflictCounts"),
    },
  };
  return clean(out) as Obj;
}

/** One top-level key per line, one anchor per line: reviewable, and a later change shows as a small diff. */
export function serialize(data: Obj): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (k === "anchors") lines.push(`${JSON.stringify(k)}:[\n${(v as Obj[]).map((a) => JSON.stringify(a)).join(",\n")}\n]`);
    else lines.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`);
  }
  return `{\n${lines.join(",\n")}\n}\n`;
}

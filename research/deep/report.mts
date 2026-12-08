// Deep Research Engine, layer L5 (P4): the report writer. Builds the anchors, the descriptive census and the evidence registers declared in
// docs/research/deep-research-engine-architecture.md section 14. Pure given the inputs; writes nothing (run-p4.mts calls meta.writeReport).
import { existsSync, readFileSync } from "node:fs";
import { normText, sha256 } from "../src/meta.mts";
import { FILE_TFS, PAIR_TFS, assembleAt, type DeepInputs, type Snapshot } from "./assemble.mts";
import { FUNDAMENTAL_CONVENTIONS } from "./fundamental.mts";
import type { LoadedInputs } from "./inputs.mts";
import { INTERMARKET_CONVENTIONS } from "./intermarket.mts";
import { MICRO_CONVENTIONS } from "./microstructure.mts";
import { KNOWLEDGE_CONFLICTS, PRIOR_FAMILIES, PRIOR_STATUS } from "./prior-evidence.mts";
import { QUANT_CONVENTIONS, QUANT_STANDARDS } from "./quantitative.mts";
import { REGIME_CONSTANTS, REGIME_CONVENTIONS } from "./regime.mts";
import { SENTIMENT_CONVENTIONS } from "./sentiment.mts";
import { TECHNICAL_CONVENTIONS } from "./technical.mts";
import { VOLUME_CONVENTIONS } from "./volume.mts";
import { renderSnapshot } from "./render.mts";

const REPO = new URL("../../", import.meta.url);

/** The anchors declared BEFORE the run (section 14): data features only. */
export const ANCHORS_UTC: string[] = [
  ...Array.from({ length: 14 }, (_, k) => `${2010 + k}-12-31T19:00:00Z`),
  "2024-05-10T21:00:00Z",
  "2012-03-14T12:00:00Z",
  "2019-03-20T12:00:00Z",
  "2020-10-28T12:00:00Z",
  "2019-12-14T12:00:00Z",
];

/** The census runs through this weekday (the last one before the cut), at 12:00 UTC. */
export const CENSUS_LAST_DAY_UTC = "2024-05-10";

const at = (isoUtc: string) => Date.parse(isoUtc) / 1000;

export function buildAnchors(inp: DeepInputs): Array<{ asOfUtc: string; snapshot: Snapshot; rendered: string[] }> {
  return ANCHORS_UTC.map((t) => {
    const snapshot = assembleAt(inp, at(t));
    return { asOfUtc: t, snapshot, rendered: renderSnapshot(snapshot) };
  });
}

export interface CensusYear {
  days: number;
  /** Per section scope, how many snapshot days had each status. */
  statusCounts: Record<string, Record<string, number>>;
  /** How many snapshot days each data-conflict rule fired on. */
  conflictCounts: Record<string, number>;
  daysWithAnyConflict: number;
  integrityFailures: number;
}

/** Counts only. `onlyYear` restricts the census to one calendar year (used by the drift test). */
export function buildCensus(inp: DeepInputs, onlyYear?: number): { rule: string; firstDayUtc: string | null; lastDayUtc: string; days: number; byYear: Record<string, CensusYear> } {
  const h1 = inp.xau.H1;
  const byYear: Record<string, CensusYear> = {};
  if (!h1) return { rule: censusRule, firstDayUtc: null, lastDayUtc: CENSUS_LAST_DAY_UTC, days: 0, byYear };
  const day0 = Math.floor(h1.s.candles[0].time / 86400) * 86400;
  const last = at(`${CENSUS_LAST_DAY_UTC}T00:00:00Z`);
  let days = 0;
  let first: string | null = null;
  for (let d = day0; d <= last; d += 86400) {
    const dow = new Date(d * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const year = new Date(d * 1000).getUTCFullYear();
    if (onlyYear !== undefined && year !== onlyYear) continue;
    const asOf = d + 12 * 3600;
    if (asOf < h1.s.candles[0].time + h1.periodSec) continue;
    const snap = assembleAt(inp, asOf);
    first ??= new Date(d * 1000).toISOString().slice(0, 10);
    days++;
    const y = (byYear[String(year)] ??= { days: 0, statusCounts: {}, conflictCounts: {}, daysWithAnyConflict: 0, integrityFailures: 0 });
    y.days++;
    const bump = (scope: string, status: string) => {
      const e = (y.statusCounts[scope] ??= {});
      e[status] = (e[status] ?? 0) + 1;
    };
    for (const f of FILE_TFS) {
      bump(`technical/${f}`, snap.technical[f].status);
      bump(`regime/${f}`, snap.regime[f].status);
      bump(`volume/${f}`, snap.volume[f].status);
      bump(`microstructure/${f}`, snap.microstructure[f].status);
    }
    for (const f of PAIR_TFS) bump(`intermarket/${f}`, snap.intermarket[f].status);
    bump("fundamental", snap.fundamental.status);
    bump("sentiment", snap.sentiment.status);
    bump("quantitative", snap.quantitative.status);
    for (const c of snap.conflicts) y.conflictCounts[c.id] = (y.conflictCounts[c.id] ?? 0) + 1;
    if (snap.conflicts.length) y.daysWithAnyConflict++;
    const ig = snap.integrity;
    if (!(ig.asOfAtOrBeforeCut && ig.everyBarClosedByAsOf && ig.sentimentAvailableByAsOf)) y.integrityFailures++;
  }
  return { rule: censusRule, firstDayUtc: first, lastDayUtc: CENSUS_LAST_DAY_UTC, days, byYear };
}

const censusRule = "every weekday at 12:00 UTC from the first day with a closed H1 bar through 2024-05-10 (the last weekday before the cut); counts of section statuses and fired conflict rules only";

export function priorEvidenceReport() {
  const hashOf = (rel: string): string | null => (existsSync(new URL(rel, REPO)) ? sha256(normText(readFileSync(new URL(rel, REPO), "utf8"))) : null);
  return {
    note: "Verdicts and pointers only. Each quote is verbatim from the cited repository file (tests/deep-p4.test.mts checks it) and each result file is pinned by its SHA-256. No performance figure is copied.",
    families: PRIOR_FAMILIES.map((f) => ({ ...f, resultFileSha256: Object.fromEntries(f.resultFiles.map((p) => [p, hashOf(p)])) })),
    status: PRIOR_STATUS,
  };
}

/** What the data does not contain at all (architecture sections 2 and 6), stated once at report level. */
export const KNOWN_ABSENT: string[] = [
  "tick, M1 and M5 history in the development period (all of it is after the cut)",
  "traded volume, real volume and order flow (only a broker tick count exists)",
  "a historical news or economic-calendar record (the calendar covers 2026-2027 only): the news regime is unknown, never calm",
  "consensus or surprise values and the full FOMC sequence",
  "SPX, VIX, oil, US2Y, breakevens and DXY intraday",
  "the dollar index and every FRED/ALFRED series: withheld, the FRED terms are not cleared",
  "EURUSD, GBPUSD and USDJPY: the broker-clock model is unvalidated for them",
  "CFTC positioning outside December 2019 with verified release dates; retail positioning; news sentiment",
  "an untouched out-of-sample period: the reserve is exposed",
];

export function buildReport(loaded: LoadedInputs, opts: { census: boolean } = { census: true }): Record<string, unknown> {
  const { inputs, hashes, droppedAfterCut } = loaded;
  const anchors = buildAnchors(inputs);
  const census = opts.census ? buildCensus(inputs) : null;
  const anchorIntegrity = anchors.every((a) => a.snapshot.integrity.asOfAtOrBeforeCut && a.snapshot.integrity.everyBarClosedByAsOf && a.snapshot.integrity.sentimentAvailableByAsOf);
  return {
    purpose: "P4 unified DESCRIPTIVE snapshots of every Deep Research Engine module at fixed anchors, a descriptive census, and the evidence and conflict registers. No hypothesis, backtest, forward return or outcome statistic.",
    design: "docs/research/deep-research-engine-architecture.md section 14 (frozen before this run)",
    cut: { epoch: inputs.cutEpoch, utc: inputs.cutUtc },
    inputs: {
      fredTermsCleared: inputs.termsCleared,
      registryStatusOfUsedSources: Object.fromEntries(Object.entries(inputs.registry).filter(([id]) => /^(xauusd-(m15|m30|h1|h4|d1|w1)|xagusd-(h1|h4|d1)|cftc-cmx-gold-verified-2019-12|dfii10-alfred|dtwexbgs-alfred|cpiaucsl-alfred|payems-alfred)$/.test(id))),
      sha256: hashes,
      droppedAfterCutCountOnly: droppedAfterCut,
    },
    regimeConstants: REGIME_CONSTANTS,
    conventions: {
      technical: TECHNICAL_CONVENTIONS,
      regime: REGIME_CONVENTIONS,
      volume: VOLUME_CONVENTIONS,
      microstructure: MICRO_CONVENTIONS,
      fundamental: FUNDAMENTAL_CONVENTIONS,
      intermarket: INTERMARKET_CONVENTIONS,
      sentiment: SENTIMENT_CONVENTIONS,
      quantitative: QUANT_CONVENTIONS,
    },
    quantitativeStandards: QUANT_STANDARDS,
    priorEvidence: priorEvidenceReport(),
    knowledgeConflicts: KNOWLEDGE_CONFLICTS,
    knownAbsent: KNOWN_ABSENT,
    lookRegister: [
      { id: "deep-p4-snapshots-v1", date: "2026-12-08", data: "XAUUSD M15-W1, XAGUSD H1/H4/D1 and the CFTC extract, development bars only (closed at or before the cut)", what: `${ANCHORS_UTC.length} full snapshots at fixed anchors and a weekday census of section statuses and conflict-rule counts`, hypothesisTested: false, "outcomesComputed": false, note: "Anchors and rules were fixed in section 14 before the run. Nothing is related to a later price." },
      { id: "deep-p2-census-v1", reference: "research/reports/deep-p2-descriptive-census.json" },
      { id: "deep-p3-census-v1", reference: "research/reports/deep-p3-descriptive-census.json" },
    ],
    selfChecks: { anchors: anchors.length, everyAnchorIntegrityTrue: anchorIntegrity, censusDays: census?.days ?? null, censusIntegrityFailures: census ? Object.values(census.byYear).reduce((n, y) => n + y.integrityFailures, 0) : null },
    anchors,
    census,
  };
}

// Deep Research Engine, layer L0: the source registry. Every data source the engine may ever touch is listed here with its
// role, clock, availability rule, development range and an explicit status; anything not admitted says why. Offline,
// read-only, descriptive. Nothing here is a signal, a score or a backtest.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { parseVerifiedCftcGoldCsv, cftcGoldObservations } from "../src/cftc-import.mts";
import { CPIAUCSL, DFII10, PAYEMS, coverage, parseAlfredInitialCsv, parseBroadDollarInitialCsv, type FredRecord } from "../src/fred-import.mts";
import { hashRawData } from "../src/dataset.mts";
import { serverToUtc } from "../src/time.mts";
import { gateAvailable, type Cut } from "./gate.mts";
import { FILE_TF, XAU_RAW, crossUrl, loadDevelopment, xauUrl } from "./loader.mts";

export type Module = "technical" | "fundamental" | "intermarket" | "volume" | "microstructure" | "sentiment" | "regime" | "quantitative";
export type Status = "admitted" | "pending-timezone-validation" | "withheld-terms" | "excluded";
export type Verdict = "PASS" | "FAIL" | "INCONCLUSIVE";

export interface SourceEntry {
  id: string;
  kind: "bars" | "macro" | "positioning" | "other";
  /** Repo-relative path. */
  path: string;
  modules: Module[];
  clock: string;
  availability: string;
  status: Status;
  reason: string;
  /** Known limits that do not change the status (for example a clock caveat). */
  caveats?: string[];
  facts: Record<string, unknown>;
}

/**
 * FRED/ALFRED terms (fetched 2026-12-08 from https://fred.stlouisfed.org/legal/, docs/research/deep-data-sources-study.md section 5):
 * clause (p) forbids storing, caching or archiving FRED Content and putting it in any database or compilation, and the machine-learning
 * clause covers "any software program or system". Until the user decides (written permission, primary sources, or accepting the risk),
 * ALFRED-derived inputs are WITHHELD from every engine run. One explicit flag; flipping it changes only this status, no file is touched.
 */
export const FRED_TERMS_CLEARED = false;
const FRED_WITHHELD = "terms: FRED Legal clause (p) forbids storing/caching/archiving FRED Content and incorporating it in any database; the ML clause covers any software program or system; not cleared by the user (docs/research/deep-data-sources-study.md section 5)";
export const XAU_CLOCK_CAVEAT = "clock: in weeks where the US and EU DST calendars disagree (Friday-close evidence, research/reports/deep-xau-friday-close-by-year.json, exploratory) and in the three weeks unexplained by the weekly-open test, treat UTC time as uncertain by up to 1 hour";

const REPO = new URL("../../", import.meta.url);
const rel = (u: URL) => decodeURIComponent(u.href.slice(REPO.href.length));
const bytesHash = (u: URL) => createHash("sha256").update(readFileSync(u)).digest("hex");
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const SERVER = "broker server clock (UTC+2 winter / UTC+3 summer); converted per bar with research/src/time.mts serverToUtc";
const BAR_AVAIL = "a bar is usable once it has CLOSED (open + period) and closed at or before the cut";
const DATE_ONLY = "ALFRED vintage is a date; availableAt = vintage date + 1 day 12:00 UTC (research/src/fred-import.mts), no intraday time invented";

const XAU_TFS = ["M15", "M30", "H1", "H4", "D1", "W1"] as const;
const FX_SYMBOLS = ["EURUSD", "GBPUSD", "USDJPY", "XAGUSD"] as const;
const FX_FILES = ["H1", "H4", "D1"] as const;
const XAU_MODULES: Module[] = ["technical", "volume", "microstructure", "regime", "quantitative"];

function barFacts(url: URL, symbol: string, file: string, cut: Cut): Record<string, unknown> {
  const tf = FILE_TF[file];
  const { series, rowsInFile, droppedAfterCut, invalidBars } = loadDevelopment(url, symbol, tf, cut.epoch);
  const n = series.candles.length;
  const byYear: Record<string, { bars: number; spreadRecorded: number }> = {};
  let zeroVol = 0;
  for (let i = 0; i < n; i++) {
    const y = String(new Date(series.candles[i].time * 1000).getUTCFullYear());
    const e = (byYear[y] ??= { bars: 0, spreadRecorded: 0 });
    e.bars++;
    if (series.spreadUsd[i] > 0) e.spreadRecorded++;
    if (series.tickVolume[i] === 0) zeroVol++;
  }
  return {
    present: true,
    sha256Bytes: bytesHash(url),
    rowsInFile,
    developmentBars: n,
    droppedAfterCut,
    invalidBars,
    firstBarUtc: n ? iso(series.candles[0].time) : null,
    lastBarCloseUtc: n ? iso(series.candles[n - 1].time + TIMEFRAME_SECONDS[tf]) : null,
    tickVolumeZeroBars: zeroVol,
    spreadRecordedShareByYear: Object.fromEntries(Object.entries(byYear).map(([y, e]) => [y, Math.round((e.spreadRecorded / e.bars) * 100) / 100])),
    barsByYear: Object.fromEntries(Object.entries(byYear).map(([y, e]) => [y, e.bars])),
  };
}

function macroFacts(url: URL, parse: (t: string) => FredRecord[], cut: Cut): Record<string, unknown> {
  const text = readFileSync(url, "utf8");
  const records = parse(text);
  const g = gateAvailable(records, cut.epoch);
  const cov = coverage(g.kept);
  return {
    present: true,
    sha256Bytes: bytesHash(url),
    records: records.length,
    keptBeforeCut: g.kept.length,
    droppedAfterCut: g.afterCut,
    unknownAvailability: g.unknownAvailability,
    missingValues: cov.missingValues,
    firstObservation: cov.firstDate,
    lastObservation: cov.lastDate,
    latestAvailableAtUtc: g.kept.length ? iso(Math.max(...g.kept.map((r) => r.availableAt as number))) : null,
  };
}

const absent = { present: false };

/**
 * Builds the registry. `tz` maps symbol -> verdict of the weekly-open test, or null if it has not been run. `close` is the result of the
 * Friday-close check (research/reports/deep-timezone-friday-close.json): per-symbol verdicts and whether the XAUUSD validity gate held.
 */
export function buildRegistry(cut: Cut, tz: Record<string, Verdict> | null, close: { valid: boolean; verdicts: Record<string, string> } | null = null): { entries: SourceEntry[]; checks: Record<string, unknown> } {
  const entries: SourceEntry[] = [];
  const checks: Record<string, unknown> = {};
  const has = (u: URL) => existsSync(u);

  // --- XAUUSD bars -------------------------------------------------------------------------------------------------
  const pins = (JSON.parse(readFileSync(new URL("../reports/oos-seal.json", import.meta.url), "utf8")) as { datasetHashes: Record<string, string> }).datasetHashes;
  const rawNow = hashRawData();
  checks.xauRawMatchesSealPins = rawNow === null ? "data not on this machine" : Object.entries(pins).every(([k, v]) => rawNow[k] === v);
  for (const f of XAU_TFS) {
    const u = xauUrl(f);
    entries.push({
      id: `xauusd-${f.toLowerCase()}`, kind: "bars", path: rel(u), modules: XAU_MODULES, clock: SERVER, availability: BAR_AVAIL,
      status: "admitted", reason: "development-period bars exist; columns used: time, OHLC (bid), tick_volume, spread", caveats: [XAU_CLOCK_CAVEAT],
      facts: has(u) ? barFacts(u, "XAUUSD", f, cut) : absent,
    });
  }
  const manifest = has(new URL("fetch-manifest.json", XAU_RAW)) ? (JSON.parse(readFileSync(new URL("fetch-manifest.json", XAU_RAW), "utf8")) as { files: Record<string, { firstServerTime?: number; requestedServerClock?: string[] }> }) : null;
  for (const f of ["M1", "M5"]) {
    const first = manifest?.files[f]?.firstServerTime;
    const firstUtc = first === undefined ? null : serverToUtc(first);
    entries.push({
      id: `xauusd-${f.toLowerCase()}`, kind: "bars", path: rel(xauUrl(f)), modules: ["microstructure"], clock: SERVER, availability: BAR_AVAIL,
      status: "excluded", reason: "no development bars: the first bar is after the cut (exposed reserve)",
      facts: { present: has(xauUrl(f)), firstBarUtc: firstUtc === null ? null : iso(firstUtc), firstBarAfterCut: firstUtc === null ? null : firstUtc >= cut.epoch },
    });
  }
  for (const [label, w] of Object.entries(manifest?.files ?? {}).filter(([k]) => k.startsWith("ticks_"))) {
    const start = w.requestedServerClock?.[0];
    entries.push({
      id: label.replace("_", "-sample-"), kind: "bars", path: `research/data/raw/ticks_sample_${label.slice(6)}.csv`, modules: ["microstructure"], clock: "tick time_msc on the broker server clock", availability: "n/a",
      status: "excluded", reason: "tick window lies entirely after the cut (exposed reserve); no development-period tick data exists",
      facts: { windowStartServerClock: start ?? null, startsAfterCut: start === undefined ? null : Date.parse(start) / 1000 >= cut.epoch },
    });
  }
  entries.push({
    id: "xauusd-real-volume-column", kind: "bars", path: "research/data/raw/{D1,H1,W1,M*}.json column 7", modules: ["volume"], clock: SERVER, availability: "n/a",
    status: "excluded", reason: "non-zero only on D1 2012-2018 (zero from 2019 and on every M1 bar); provenance unverified; never read by the loaders", facts: {},
  });

  // --- Cross-market bars (EURUSD, GBPUSD, USDJPY, XAGUSD): admitted only if the weekly-open test passes --------------
  for (const sym of FX_SYMBOLS)
    for (const f of FX_FILES) {
      const u = crossUrl(sym, f);
      const v = tz?.[sym];
      const c = close?.valid ? close.verdicts[sym] : undefined;
      // admitted by the weekly-open test, or (for a symbol that failed it) by a Friday-close PASS under a valid validity gate
      const status: Status = v === "PASS" || c === "PASS" ? "admitted" : v === undefined ? "pending-timezone-validation" : "excluded";
      const closeNote = close === null ? "Friday-close check not run" : !close.valid ? "Friday-close check INVALID (XAUUSD validity gate failed)" : `Friday-close check ${c}`;
      entries.push({
        id: `${sym.toLowerCase()}-${f.toLowerCase()}`, kind: "bars", path: rel(u), modules: ["intermarket", "volume", "microstructure"],
        clock: `${SERVER}; the calendar model was validated on XAUUSD only`, availability: BAR_AVAIL, status,
        reason: v === "PASS" ? "weekly-open test passed (research/reports/deep-timezone-validation-fx.json)" : v === undefined ? "weekly-open test not yet run" : `weekly-open test ${v}; ${closeNote} (research/reports/deep-timezone-friday-close.json): excluded for time reasons`,
        caveats: v === "PASS" ? [XAU_CLOCK_CAVEAT.replace(/^clock: /, "clock (XAUUSD evidence, same server): ")] : undefined,
        facts: has(u) ? barFacts(u, sym, f, cut) : absent,
      });
    }

  // --- Macro (ALFRED initial releases) ----------------------------------------------------------------------------
  const fred = new URL("../data/fred/", import.meta.url);
  const macro: Array<[string, string, Module[], (t: string) => FredRecord[]]> = [
    ["dfii10-alfred", "phase-08-6/DFII10-initial-development.csv", ["fundamental"], (t) => parseAlfredInitialCsv(t, DFII10)],
    ["dtwexbgs-alfred", "phase-08-7/DTWEXBGS-initial-development.csv", ["intermarket"], parseBroadDollarInitialCsv],
    ["cpiaucsl-alfred", "phase-08-8/CPIAUCSL-initial-development.csv", ["fundamental"], (t) => parseAlfredInitialCsv(t, CPIAUCSL)],
    ["payems-alfred", "phase-08-8/PAYEMS-initial-development.csv", ["fundamental"], (t) => parseAlfredInitialCsv(t, PAYEMS)],
  ];
  for (const [id, p, modules, parse] of macro) {
    const u = new URL(p, fred);
    entries.push({
      id, kind: "macro", path: rel(u), modules, clock: "observation date only (no time of day); vintage date only", availability: DATE_ONLY,
      status: FRED_TERMS_CLEARED ? "admitted" : "withheld-terms",
      reason: "ALFRED Initial Release Only, development limits; first-release values, no later revisions. Passes the cut and availability checks; " + (FRED_TERMS_CLEARED ? "terms cleared by the user" : FRED_WITHHELD),
      facts: has(u) ? macroFacts(u, parse, cut) : absent,
    });
  }
  const dfiiNow = new URL("DFII10.csv", fred);
  entries.push({
    id: "dfii10-current-vintage", kind: "macro", path: rel(dfiiNow), modules: ["fundamental"], clock: "observation date only", availability: "none (current vintage)",
    status: "excluded", reason: "current vintage: values may be revisions that did not exist at the time, and the file runs past the cut",
    facts: has(dfiiNow)
      ? { present: true, rowsOnOrAfterCutDate: readFileSync(dfiiNow, "utf8").split(/\r?\n/).slice(1).filter((l) => /^\d{4}-\d{2}-\d{2},/.test(l) && l.slice(0, 10) >= cut.utc.slice(0, 10)).length }
      : absent,
  });
  entries.push({
    id: "dfii10-initial-per-year-and-sample", kind: "macro", path: "research/data/fred/phase-08-6/DFII10-initial-<year>.csv; research/data/fred/DFII10-initial-2019-12-20_2020-01-10/", modules: ["fundamental"], clock: "date only", availability: DATE_ONLY,
    status: "excluded", reason: "inputs of the combined development file, and a bounded sample; use the combined file only", facts: {},
  });

  // --- CFTC positioning ---------------------------------------------------------------------------------------------
  const cftc = new URL("../data/cftc/phase-08-9/cmx-gold-dec2019-verified.csv", import.meta.url);
  let cftcFacts: Record<string, unknown> = absent;
  if (has(cftc)) {
    const rec = parseVerifiedCftcGoldCsv(readFileSync(cftc, "utf8"));
    const obs = cftcGoldObservations(rec).observations;
    const g = gateAvailable(obs, cut.epoch);
    cftcFacts = { present: true, sha256Bytes: bytesHash(cftc), reports: rec.length, firstReportDate: rec[0]?.reportDate ?? null, lastReportDate: rec[rec.length - 1]?.reportDate ?? null, observations: obs.length, keptBeforeCut: g.kept.length, droppedAfterCut: g.afterCut };
  }
  entries.push({
    id: "cftc-cmx-gold-verified-2019-12", kind: "positioning", path: rel(cftc), modules: ["sentiment"], clock: "report date (Tuesday); public later", availability: "verified publication date per row; following day 12:00 UTC boundary (research/src/cftc-import.mts)",
    status: "admitted", reason: "five reports with release dates cross-checked against dated CFTC pages; terms: CFTC Web Policy (fetched 2026-12-08): government information is public domain, acknowledgement requested; no release date is inferred for any other report", facts: cftcFacts,
  });
  entries.push({
    id: "cftc-disaggregated-2019-annual", kind: "positioning", path: "research/data/cftc/phase-08-9/fut_disagg_txt_2019.zip", modules: ["sentiment"], clock: "report date", availability: "none verified",
    status: "excluded", reason: "52 reports but release dates are not verified except for the five above; the annual file may contain later corrections", facts: {},
  });

  // --- Other ---------------------------------------------------------------------------------------------------------
  const fwd = new URL("../../evaluation/forward/data/", import.meta.url);
  entries.push({
    id: "forward-data", kind: "other", path: "evaluation/forward/data/", modules: [], clock: SERVER, availability: "n/a",
    status: "excluded", reason: "fetched after the freeze: entirely exposed reserve", facts: { present: has(fwd) },
  });
  const bt = new URL("../../.backtest-data/", import.meta.url);
  entries.push({
    id: "backtest-data-legacy", kind: "other", path: ".backtest-data/{duka,histdata,mt5}", modules: [], clock: "unknown", availability: "n/a",
    status: "excluded", reason: "unknown provenance and timestamps; independent-source admission failed (docs/research/phase-12-1-independent-data-protocol.md, phase-12-2-source-admission.md)",
    facts: { present: has(bt), subfolders: has(bt) ? readdirSync(bt, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [] },
  });
  return { entries, checks };
}

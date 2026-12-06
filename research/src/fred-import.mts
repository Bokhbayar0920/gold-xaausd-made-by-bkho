// Phase 08.4: offline import of publicly available FRED/ALFRED economic observations (educational; first series DFII10).
// Parses local text only (no network, no API key, no dependency). Keeps attribution, units, observation dates, vintage
// dates and availability. A timestamp that cannot be verified stays null ("unknown") and such a record is NEVER given to
// the market-context model, because it could not be placed causally. Values are never filled in; "." is missing.
// No leans, no signals; separate from trading decisions and strategy evaluation.
import type { Category, Observation } from "./market-context.mts";

export interface SeriesMeta {
  id: string;
  title: string;
  units: string;
  frequency: string;
  /** Attribution text to carry with every record. */
  source: string;
}

/** Descriptive metadata for DFII10 as published on FRED (retrieval pages are the authority; re-check before relying on it). */
export const DFII10: SeriesMeta = {
  id: "DFII10",
  title: "Market Yield on U.S. Treasury Securities at 10-Year Constant Maturity, Quoted on an Investment Basis, Inflation-Indexed",
  units: "Percent",
  frequency: "Daily",
  source: "Board of Governors of the Federal Reserve System (US), via FRED, Federal Reserve Bank of St. Louis",
};

/** ALFRED README has two historical metadata regimes for this Federal Reserve broad index. It is not ICE DXY. */
export const DTWEXBGS_EARLY: SeriesMeta = {
  id: "DTWEXBGS",
  title: "Trade Weighted U.S. Dollar Index: Broad, Goods and Services",
  units: "Index Jan 2, 2006=100",
  frequency: "Daily",
  source: "Board of Governors of the Federal Reserve System (US), H.10, via ALFRED, Federal Reserve Bank of St. Louis",
};
export const DTWEXBGS: SeriesMeta = {
  ...DTWEXBGS_EARLY,
  title: "Nominal Broad U.S. Dollar Index",
  units: "Index Jan 2006=100",
};

/** ALFRED Initial Release Only metadata, checked against each downloaded README. Levels, not changes or surprises. */
export const CPIAUCSL: SeriesMeta = {
  id: "CPIAUCSL",
  title: "Consumer Price Index for All Urban Consumers: All Items in U.S. City Average",
  units: "Index 1982-1984=100, Seasonally Adjusted",
  frequency: "Monthly",
  source: "U.S. Bureau of Labor Statistics, Consumer Price Index, via ALFRED, Federal Reserve Bank of St. Louis",
};
export const PAYEMS: SeriesMeta = {
  id: "PAYEMS",
  title: "All Employees, Total Nonfarm",
  units: "Thousands of Persons, Seasonally Adjusted",
  frequency: "Monthly",
  source: "U.S. Bureau of Labor Statistics, Employment Situation, via ALFRED, Federal Reserve Bank of St. Louis",
};

/** One statement with a documented public release instant; no claim about the internal decision time. */
export function december2019FomcStatement(): Observation {
  const publicAt = Date.parse("2019-12-11T19:00:00Z") / 1000; // 2 p.m. EST, per original Fed statement
  return {
    category: "fundamental",
    name: "FOMC-target-range",
    value: "Maintained federal funds target range at 1.50–1.75 percent",
    status: "available",
    source: "Board of Governors of the Federal Reserve System, FOMC statement, 2019-12-11; https://www.federalreserve.gov/monetarypolicy/files/monetary20191211a1.pdf",
    observedAt: publicAt,
    availableAt: publicAt,
    limitations: ["public statement time: 2019-12-11 2 p.m. EST (19:00 UTC); internal decision time unknown", "target-range units: Percent", "one verified meeting only; other policy decisions are missing", "no consensus expectation or surprise value"],
  };
}

export interface FredRecord {
  series: SeriesMeta;
  /** Observation date, YYYY-MM-DD (the day the value refers to). */
  date: string;
  /** null = missing ("." in FRED); never imputed. */
  value: number | null;
  /** First vintage (YYYY-MM-DD) in which this value appeared, or null when the input has no vintage information. */
  vintageStart: string | null;
  /** UTC seconds the value was verifiably public, or null = unknown (not guessed). */
  availableAt: number | null;
  availabilityNote: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86400;
// ALFRED gives a publication DATE, not a time or timezone. The following 12:00 UTC is after
// that calendar day across US timezones, including Hawaii, without claiming an exact release instant.
const UNKNOWN_US_RELEASE_BOUNDARY = DAY + 12 * 3600;

/** UTC seconds at 00:00 of a real calendar date; throws on malformed or impossible dates. */
export function dayEpoch(d: string): number {
  if (!DATE.test(d)) throw new Error(`bad date: ${d}`);
  const t = Date.parse(`${d}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== d) throw new Error(`bad date: ${d}`);
  return t / 1000;
}

function value(raw: string): number | null {
  const s = raw.trim();
  if (s === "" || s === ".") return null;
  const v = Number(s);
  if (!Number.isFinite(v)) throw new Error(`bad value: ${raw}`);
  return v;
}

/**
 * Plain fredgraph CSV ("observation_date,<ID>"). It carries the CURRENT vintage only: no vintage dates, so availability
 * is unknown for every record.
 */
export function parseFredCsv(text: string, series: SeriesMeta = DFII10): FredRecord[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const head = lines.shift()?.split(",").map((h) => h.trim());
  if (!head || head.length !== 2 || head[0] !== "observation_date" || head[1] !== series.id) throw new Error(`expected a header "observation_date,${series.id}"`);
  const seen = new Set<string>();
  return lines.map((l) => {
    const [d, v, ...rest] = l.split(",");
    if (rest.length || v === undefined) throw new Error(`bad row: ${l}`);
    dayEpoch(d);
    if (seen.has(d)) throw new Error(`duplicate observation date: ${d}`);
    seen.add(d);
    return { series, date: d, value: value(v), vintageStart: null, availableAt: null, availabilityNote: "current-vintage export: vintage and release time unknown" };
  });
}

/**
 * FRED/ALFRED API JSON ({ observations: [{ realtime_start, realtime_end, date, value }] }).
 * `firstSeen: true` must be declared ONLY when the query returns each value's first vintage (ALFRED initial-release or
 * all-vintage output); then realtime_start is the first day the value was in the database. The release time within that
 * day and timezone are unknown, so availability is conservatively the next day at 12:00 UTC. Otherwise it stays unknown.
 */
export function parseFredJson(text: string, series: SeriesMeta = DFII10, opts: { firstSeen?: boolean } = {}): FredRecord[] {
  const body = JSON.parse(text) as { observations?: Array<{ realtime_start?: string; date?: string; value?: string }> };
  if (!Array.isArray(body.observations)) throw new Error("missing observations array");
  return body.observations.map((o) => {
    if (typeof o.date !== "string" || typeof o.value !== "string") throw new Error("observation needs string date and value");
    dayEpoch(o.date);
    const vintageStart = typeof o.realtime_start === "string" ? (dayEpoch(o.realtime_start), o.realtime_start) : null;
    const verified = opts.firstSeen === true && vintageStart !== null;
    return {
      series,
      date: o.date,
      value: value(o.value),
      vintageStart,
      availableAt: verified ? dayEpoch(vintageStart as string) + UNKNOWN_US_RELEASE_BOUNDARY : null,
      availabilityNote: verified ? "first vintage date per ALFRED; exact time and timezone unknown, so next day 12:00 UTC is used" : "vintage not declared as first-seen: availability unknown",
    };
  });
}

/**
 * ALFRED web download, "Observations, Initial Release Only", zipped CSV data member.
 * Verify the accompanying README says the exact output format, series ID, source, units and frequency before calling.
 * Empty cells (used for holiday gaps) are missing. No revisions or values are inferred.
 */
export function parseAlfredInitialCsv(text: string, series: SeriesMeta = DFII10): FredRecord[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const head = lines.shift()?.trim();
  if (head !== `period_start_date,${series.id},realtime_start_date`) throw new Error(`expected ALFRED initial-release header for ${series.id}`);
  const seen = new Set<string>();
  return lines.map((line) => {
    const cols = line.split(",");
    if (cols.length !== 3) throw new Error(`bad row: ${line}`);
    const [date, raw, vintageStart] = cols;
    dayEpoch(date);
    dayEpoch(vintageStart);
    if (seen.has(date)) throw new Error(`duplicate observation date: ${date}`);
    seen.add(date);
    return {
      series, date, value: value(raw), vintageStart,
      availableAt: dayEpoch(vintageStart) + UNKNOWN_US_RELEASE_BOUNDARY,
      availabilityNote: "ALFRED Initial Release Only; exact release time and timezone unknown, so next day 12:00 UTC is used",
    };
  });
}

/** Assign the ALFRED README's unit/title regime by initial-release vintage; no rebasing or filling. */
export function parseBroadDollarInitialCsv(text: string): FredRecord[] {
  return parseAlfredInitialCsv(text, DTWEXBGS).map((r) => ({
    ...r,
    series: r.vintageStart !== null && r.vintageStart < "2019-06-24" ? DTWEXBGS_EARLY : DTWEXBGS,
  }));
}

/**
 * Records that can enter the context model: availability verified and not before the observation date. Everything else is
 * returned in `excluded` with a reason, never silently dropped or guessed. No `lean` is ever set.
 */
export function toObservations(records: FredRecord[], category: Category = "fundamental"): { observations: Observation[]; excluded: Array<{ date: string; reason: string }> } {
  const observations: Observation[] = [];
  const excluded: Array<{ date: string; reason: string }> = [];
  for (const r of records) {
    const observedAt = dayEpoch(r.date);
    if (r.availableAt === null) excluded.push({ date: r.date, reason: "availability unknown" });
    else if (r.availableAt < observedAt) excluded.push({ date: r.date, reason: "availability precedes observation date" });
    else {
      observations.push({
        category,
        name: `${r.series.id}`,
        value: r.value,
        status: r.value === null ? "missing" : "available",
        source: `${r.series.source}; series ${r.series.id}`,
        observedAt,
        availableAt: r.availableAt,
        limitations: [`title: ${r.series.title}`, `units: ${r.series.units}`, `frequency: ${r.series.frequency}`, r.availabilityNote, "public economic series, not a trading input"],
      });
    }
  }
  return { observations, excluded };
}

export function coverage(records: FredRecord[]) {
  const dates = records.map((r) => r.date).sort();
  return {
    records: records.length,
    missingValues: records.filter((r) => r.value === null).length,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    withVintageDate: records.filter((r) => r.vintageStart !== null).length,
    availabilityVerified: records.filter((r) => r.availableAt !== null).length,
    availabilityUnknown: records.filter((r) => r.availableAt === null).length,
  };
}

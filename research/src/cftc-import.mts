// Offline CFTC Disaggregated Futures Only gold positioning. Callers must verify each dated source page
// and its publication/update date before providing a row. No release date is inferred from a report date.
import { dayEpoch } from "./fred-import.mts";
import type { Observation } from "./market-context.mts";

export const CFTC_GOLD_NAMES = ["CMX-gold-open-interest", "CMX-gold-managed-money-long", "CMX-gold-managed-money-short", "CMX-gold-managed-money-spreading"] as const;
const HEADER = "report_date,release_date,open_interest,managed_money_long,managed_money_short,managed_money_spreading,source_url";
const SOURCE_ROOT = "https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf";
const BOUNDARY = 86400 + 12 * 3600; // date-only archive footer: following day 12:00 UTC

export interface CftcGoldRecord {
  reportDate: string;
  releaseDate: string | null;
  openInterest: number | null;
  managedMoneyLong: number | null;
  managedMoneyShort: number | null;
  managedMoneySpreading: number | null;
  sourceUrl: string;
}

function count(raw: string): number | null {
  if (raw === "") return null;
  if (!/^\d+$/.test(raw)) throw new Error(`invalid CFTC contract count: ${raw}`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new Error("CFTC contract count exceeds safe integer range");
  return n;
}

export function parseVerifiedCftcGoldCsv(text: string): CftcGoldRecord[] {
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines.shift() !== HEADER) throw new Error("invalid CFTC gold extract header");
  const seen = new Set<string>();
  return lines.map((line) => {
    const cols = line.split(",");
    if (cols.length !== 7) throw new Error("invalid CFTC gold extract row");
    const [reportDate, rawReleaseDate, openInterest, managedMoneyLong, managedMoneyShort, managedMoneySpreading, sourceUrl] = cols;
    dayEpoch(reportDate);
    if (rawReleaseDate) dayEpoch(rawReleaseDate);
    if (seen.has(reportDate)) throw new Error(`duplicate CFTC report date: ${reportDate}`);
    seen.add(reportDate);
    if (!sourceUrl.startsWith(SOURCE_ROOT) || !sourceUrl.endsWith(".htm")) throw new Error("unverified CFTC source URL");
    return { reportDate, releaseDate: rawReleaseDate || null, openInterest: count(openInterest), managedMoneyLong: count(managedMoneyLong), managedMoneyShort: count(managedMoneyShort), managedMoneySpreading: count(managedMoneySpreading), sourceUrl };
  });
}

export function cftcGoldObservations(records: CftcGoldRecord[]): { observations: Observation[]; excluded: Array<{ reportDate: string; reason: string }> } {
  const observations: Observation[] = [];
  const excluded: Array<{ reportDate: string; reason: string }> = [];
  for (const r of records) {
    const observedAt = dayEpoch(r.reportDate);
    if (!r.releaseDate) { excluded.push({ reportDate: r.reportDate, reason: "historical release date unverified" }); continue; }
    const availableAt = dayEpoch(r.releaseDate) + BOUNDARY;
    if (availableAt <= observedAt) { excluded.push({ reportDate: r.reportDate, reason: "release precedes report date" }); continue; }
    const vals = [r.openInterest, r.managedMoneyLong, r.managedMoneyShort, r.managedMoneySpreading];
    vals.forEach((value, i) => observations.push({
      category: "sentiment", name: CFTC_GOLD_NAMES[i], value, status: value === null ? "missing" : "available",
      source: "CFTC Disaggregated Futures Only, GOLD - COMMODITY EXCHANGE INC., CFTC code 088691",
      observedAt, availableAt,
      limitations: [`report date: ${r.reportDate}; publication/update date: ${r.releaseDate}`, `dated source page: ${r.sourceUrl}`, "units: futures contracts of 100 troy ounces; values are contract counts", "managed money classification is CFTC reported positions, not OTC XAUUSD sentiment", "archived annual files may incorporate later corrections; only rows cross-checked against dated report pages are admitted", "archive gives publication date, not exact release timestamp; available next day 12:00 UTC"],
    }));
  }
  return { observations, excluded };
}

// Deep Research Engine, module Sentiment (descriptive). The only positioning data is five verified CFTC COMEX gold futures reports from
// December 2019. At any as-of time the module reports the latest report whose release date was VERIFIED and is already public, its age,
// and the shares of open interest; before the first report it is missing, and long after the last it is stale. Futures positioning of
// COMEX managed money is neither OTC XAUUSD customer sentiment nor a forecast (vault: Sentiment and Contrary Opinion; CFTC CMX Gold note;
// Donnelly ch. 9: sentiment and positioning differ, the COT covers about 10% of interbank volume). Murphy's "commercials are usually right"
// is a predictive claim with no data and is not used. No release date is ever inferred from a report date.
import { admit, type Datum } from "./evidence.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

/** Reports are weekly (Tuesday as-of, public the following Friday); older than a week plus three days means a cycle was skipped. */
export const STALE_AFTER_DAYS = 10;

export const SENTIMENT_CONVENTIONS: Convention[] = [
  { name: "Managed-money long/short/spreading as shares of open interest (COMEX gold futures, CFTC 088691)", source: "Sentiment and Contrary Opinion; Research Library 'CFTC CMX Gold - Dated Futures Positioning' (five cross-checked December 2019 reports); Murphy ch. 7 pdf pp. 170-173 and Donnelly ch. 9 pdf pp. 202-205 are opinions without data", tag: "Opinion · descriptive", evidence: "none in the source", use: "descriptive label only" },
  { name: "Stale after 10 days", source: "engine-defined from the weekly cadence (docs/research/deep-data-sources-study.md); no book gives it", tag: "Interpretation", evidence: "none in the source", use: "descriptive label only" },
];

export interface SentimentFacts {
  latestReport: null | {
    reportDate: string;
    availableAtUtc: string;
    ageDays: number;
    stale: boolean;
    openInterest: number | null;
    managedMoneyLong: number | null;
    managedMoneyShort: number | null;
    managedMoneySpreading: number | null;
    longShareOfOpenInterest: number | null;
    shortShareOfOpenInterest: number | null;
    netShareOfOpenInterest: number | null;
  };
  reportsAvailable: number;
  refused: Record<string, number>;
}

export function sentimentAt(data: Datum[], asOfEpoch: number, cutEpoch: number): ModuleResult<SentimentFacts> {
  const refused: Record<string, number> = {};
  const usable: Datum[] = [];
  for (const d of data) {
    const a = admit(d, asOfEpoch, cutEpoch);
    if (a.ok) usable.push(d);
    else refused[a.reason] = (refused[a.reason] ?? 0) + 1;
  }
  const dates = [...new Set(usable.map((d) => d.observedAt))].sort((a, b) => a - b);
  const missing = ["retail positioning and news sentiment: not in the data", "any CFTC report outside December 2019 with a verified release date: not in the data"];
  const caveats = ["COMEX futures positioning of managed money is not OTC XAUUSD customer sentiment", "positioning describes holdings, it is not a forecast; sentiment usually follows price (Donnelly ch. 9, an opinion)"];
  if (!dates.length) {
    return { module: "sentiment", asOfUtc: iso(asOfEpoch), status: "missing", facts: { latestReport: null, reportsAvailable: 0, refused }, missing: ["no verified CFTC report was public at the as-of time", ...missing], caveats, conventions: SENTIMENT_CONVENTIONS };
  }
  const last = dates[dates.length - 1];
  const rows = usable.filter((d) => d.observedAt === last);
  const get = (name: string) => rows.find((d) => d.name === name)?.value ?? null;
  const oi = get("CMX-gold-open-interest");
  const lg = get("CMX-gold-managed-money-long");
  const sh = get("CMX-gold-managed-money-short");
  const sp = get("CMX-gold-managed-money-spreading");
  const share = (v: number | null) => (v !== null && oi !== null && oi > 0 ? Math.round((v / oi) * 1e6) / 1e6 : null);
  const availableAt = Math.max(...rows.map((d) => d.availability.at as number));
  const age = (asOfEpoch - availableAt) / 86400;
  const stale = age > STALE_AFTER_DAYS;
  if (stale) missing.unshift(`the latest verified report is ${Math.floor(age)} days old: stale`);
  return {
    module: "sentiment",
    asOfUtc: iso(asOfEpoch),
    status: "partial", // only 5 reports exist; everything else is missing by design
    facts: {
      latestReport: {
        reportDate: iso(last).slice(0, 10),
        availableAtUtc: iso(availableAt),
        ageDays: Math.round(age * 100) / 100,
        stale,
        openInterest: oi,
        managedMoneyLong: lg,
        managedMoneyShort: sh,
        managedMoneySpreading: sp,
        longShareOfOpenInterest: share(lg),
        shortShareOfOpenInterest: share(sh),
        netShareOfOpenInterest: lg !== null && sh !== null && oi !== null && oi > 0 ? Math.round(((lg - sh) / oi) * 1e6) / 1e6 : null,
      },
      reportsAvailable: dates.length,
      refused,
    },
    missing,
    caveats,
    conventions: SENTIMENT_CONVENTIONS,
  };
}

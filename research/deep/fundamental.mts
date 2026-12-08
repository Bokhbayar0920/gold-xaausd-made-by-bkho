// Deep Research Engine, module Fundamental (descriptive). What the dated first-release macro records show at an as-of instant: the latest
// value that was PUBLIC then, its age, and the change from the previous release. Levels of CPI and payrolls are not rates and not
// surprises (no consensus is in the data). ALFRED-derived inputs are used only when the registry says the terms are cleared; otherwise the
// module returns "withheld-terms" without reading a value. Vault: Gold Macroeconomic Associations (Barsky et al.: associations in annual,
// quarterly and daily regressions, not intraday and not causal), Market Expectations and Economic Surprises, Monetary Policy and Interest Rates.
import { admit, type Datum } from "./evidence.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const FUNDAMENTAL_SERIES = ["DFII10", "CPIAUCSL", "PAYEMS"] as const;

export const FUNDAMENTAL_CONVENTIONS: Convention[] = [
  { name: "Real yield, CPI level and payroll level as the latest PUBLIC first-release value", source: "Gold Macroeconomic Associations (Barsky et al., Chicago Fed Letter 464, 2021, figs. 4-6: a negative real-rate association, sample- and specification-bound, daily regression explains 1.2%); Historical Simulation Integrity (a publication date does not authorize same-day intraday use)", tag: "Evidence, method", evidence: "cited, unverified here", use: "descriptive label only" },
  { name: "Availability = vintage date + 1 day 12:00 UTC", source: "research/src/fred-import.mts; ALFRED provides dates, not times (vault: ALFRED DFII10 - Initial Release Sample)", tag: "Interpretation", evidence: "method only", use: "descriptive label only" },
];

export interface SeriesFact {
  series: string;
  latest: { value: number | null; observedDate: string; availableAtUtc: string; ageDays: number } | null;
  previousRelease: { value: number | null; observedDate: string } | null;
  /** latest - previous release, in the series' own units (levels of CPI/PAYEMS: a level change, not an inflation rate or a surprise). */
  levelChange: number | null;
  /** Observations whose period had ended by the as-of time but were not yet public: shows the publication lag. */
  observedButNotYetPublic: number;
  refused: Record<string, number>;
}

export interface FundamentalFacts {
  termsCleared: boolean;
  series: SeriesFact[];
}

const day = (sec: number) => iso(sec).slice(0, 10);

export function fundamentalAt(data: Datum[], asOfEpoch: number, cutEpoch: number, termsCleared: boolean): ModuleResult<FundamentalFacts> {
  const missing = ["consensus and surprise values: not in the data", "full FOMC statement sequence and event times: not in the data (one statement, 2019-12)", "inflation expectations (breakevens): not in the data", "inflation RATES: not derived (first-release levels come from different vintages)"];
  if (!termsCleared) {
    return {
      module: "fundamental",
      asOfUtc: iso(asOfEpoch),
      status: "withheld-terms",
      facts: { termsCleared: false, series: [] },
      missing: ["ALFRED-derived series withheld: FRED terms not cleared by the user (docs/research/deep-data-sources-study.md section 5)", ...missing],
      caveats: ["no value was read"],
      conventions: FUNDAMENTAL_CONVENTIONS,
    };
  }
  const series: SeriesFact[] = [];
  for (const id of FUNDAMENTAL_SERIES) {
    const all = data.filter((d) => d.name === id);
    const refused: Record<string, number> = {};
    const usable: Datum[] = [];
    for (const d of all) {
      const a = admit(d, asOfEpoch, cutEpoch);
      if (a.ok) usable.push(d);
      else refused[a.reason] = (refused[a.reason] ?? 0) + 1;
    }
    // latest by observation date among values already public; blanks (holiday gaps) never count as a value
    const numeric = usable.filter((d) => d.value !== null).sort((a, b) => a.observedAt - b.observedAt || (a.availability.at as number) - (b.availability.at as number));
    const latest = numeric[numeric.length - 1];
    const prev = numeric[numeric.length - 2];
    series.push({
      series: id,
      latest: latest ? { value: latest.value, observedDate: day(latest.observedAt), availableAtUtc: iso(latest.availability.at as number), ageDays: Math.round(((asOfEpoch - (latest.availability.at as number)) / 86400) * 100) / 100 } : null,
      previousRelease: prev ? { value: prev.value, observedDate: day(prev.observedAt) } : null,
      levelChange: latest && prev && latest.value !== null && prev.value !== null ? Math.round((latest.value - prev.value) * 1e6) / 1e6 : null,
      observedButNotYetPublic: all.filter((d) => d.observedAt <= asOfEpoch && d.availability.at !== null && d.availability.at > asOfEpoch && d.availability.at <= cutEpoch).length,
      refused,
    });
  }
  const gaps = series.filter((s) => s.latest === null).map((s) => `${s.series}: no value public at the as-of time`);
  return {
    module: "fundamental",
    asOfUtc: iso(asOfEpoch),
    status: "partial", // consensus, surprises and expectations are always missing
    facts: { termsCleared: true, series },
    missing: [...gaps, ...missing],
    caveats: ["first-release values only: later revisions are not used", "associations in the literature are not intraday and not causal (Barsky et al., 2021)"],
    conventions: FUNDAMENTAL_CONVENTIONS,
  };
}

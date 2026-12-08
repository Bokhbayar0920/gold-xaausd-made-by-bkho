// Deep Research Engine: how a dated fact says WHEN it became public, and the one gate that decides whether it may be used.
// The basis of an availability time is part of its TYPE. "inferred" (for example a report date plus an assumed delay) is a value the
// gate always rejects: a release date that was not read from a dated source is never turned into a fact by arithmetic.
import { gateAvailable, type Dated } from "./gate.mts";
import type { FredRecord } from "../src/fred-import.mts";
import type { Observation } from "../src/market-context.mts";

export type Availability =
  /** Read from a dated source page (CFTC historical page footer, ...). Boundary conventions are applied by the importer. */
  | { basis: "verified-release"; at: number }
  /** An ALFRED vintage DATE (no time of day): the importer's conservative boundary, vintage date + 1 day 12:00 UTC. */
  | { basis: "vintage-date-conservative"; at: number }
  /** Derived by a rule (e.g. Tuesday report date + 3 days). NEVER admitted. */
  | { basis: "inferred"; at: number }
  | { basis: "unknown"; at: null };

export interface Datum {
  id: string;
  /** What the value is, e.g. "DFII10" or "CMX-gold-managed-money-long". */
  name: string;
  value: number | null;
  /** UTC seconds the value refers to (a day for macro series, the report date for CFTC). */
  observedAt: number;
  availability: Availability;
  source: string;
  limitations: string[];
}

export type Admission = { ok: true } | { ok: false; reason: string };

/** The only admission rule: availability read from a dated source, at or before the as-of instant and the cut. */
export function admit(d: Datum, asOfEpoch: number, cutEpoch: number): Admission {
  const a = d.availability;
  if (a.basis === "inferred") return { ok: false, reason: "availability is inferred, not read from a dated source" };
  if (a.basis === "unknown" || a.at === null) return { ok: false, reason: "availability unknown" };
  if (a.at > cutEpoch) return { ok: false, reason: "available only after the cut (exposed reserve)" };
  if (a.at > asOfEpoch) return { ok: false, reason: "not yet public at the as-of time" };
  return { ok: true };
}

/** An availability derived from a report date by a delay rule. Exists so the rejection can be tested; no module may admit it. */
export const inferredAvailability = (reportEpoch: number, delaySeconds: number): Availability => ({ basis: "inferred", at: reportEpoch + delaySeconds });

export function fromFredRecord(r: FredRecord, dayEpoch: (d: string) => number): Datum {
  return {
    id: `${r.series.id}@${r.date}`,
    name: r.series.id,
    value: r.value,
    observedAt: dayEpoch(r.date),
    availability: r.availableAt === null ? { basis: "unknown", at: null } : { basis: "vintage-date-conservative", at: r.availableAt },
    source: r.series.source,
    limitations: [r.availabilityNote],
  };
}

/** CFTC observations come only from reports whose release date was verified against a dated page (research/src/cftc-import.mts). */
export function fromCftcObservation(o: Observation): Datum {
  return {
    id: `${o.name}@${o.observedAt}`,
    name: o.name,
    value: typeof o.value === "number" ? o.value : null,
    observedAt: o.observedAt,
    availability: { basis: "verified-release", at: o.availableAt },
    source: o.source,
    limitations: o.limitations ?? [],
  };
}

/** Data usable under the cut, with the reasons the rest was refused (counts). */
export function usableUnderCut(ds: Datum[], cutEpoch: number): { usable: Datum[]; refused: Record<string, number> } {
  const refused: Record<string, number> = {};
  const usable: Datum[] = [];
  for (const d of ds) {
    const a = admit(d, cutEpoch, cutEpoch);
    if (a.ok) usable.push(d);
    else refused[a.reason] = (refused[a.reason] ?? 0) + 1;
  }
  return { usable, refused };
}

// keep the importers' own gate reachable from here, for callers holding raw records
export { gateAvailable };
export type { Dated };

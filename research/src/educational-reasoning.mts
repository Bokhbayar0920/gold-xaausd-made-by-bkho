// Measurement checks for offline education; no market verdict or trading action.
import { CATEGORIES, type ContextSnapshot, type Observation } from "./market-context.mts";

export type EvidenceState = "fresh" | "stale" | "missing" | "future" | "conflicting";
export interface EvidenceItem { category: string; name: string; state: EvidenceState; sources: string[]; }

export function assessEvidence(snapshot: ContextSnapshot, required: Partial<Record<(typeof CATEGORIES)[number], string[]>>, maxAgeSeconds: number): EvidenceItem[] {
  if (!Number.isFinite(snapshot.asOf) || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0) throw new Error("invalid evidence clock or age");
  const out: EvidenceItem[] = [];
  for (const category of CATEGORIES) for (const name of required[category] ?? []) {
    const rows = snapshot.categories[category].filter((row) => row.name === name);
    const available = rows.filter((row): row is Observation => "availableAt" in row && row.status === "available");
    const visible = available.filter((row) => row.availableAt <= snapshot.asOf && row.observedAt <= snapshot.asOf);
    const sources = visible.map((row) => row.source);
    let state: EvidenceState = "missing";
    if (available.length && !visible.length) state = "future";
    else if (visible.length) {
      const distinct = new Set(visible.map((row) => JSON.stringify(row.value)));
      state = distinct.size > 1 ? "conflicting" : visible.some((row) => snapshot.asOf - row.observedAt > maxAgeSeconds) ? "stale" : "fresh";
    }
    out.push({ category, name, state, sources });
  }
  return out;
}

export type Measure = { value: number; unit: string; observedAt: number };
export type Result = { status: "valid"; value: number } | { status: "insufficient"; reason: string };

export function positioningShare(count: Measure | null, openInterest: Measure | null): Result {
  if (!count || !openInterest || count.unit !== "contracts" || openInterest.unit !== "contracts" || !Number.isFinite(count.value) || !Number.isFinite(openInterest.value) || count.value < 0 || openInterest.value <= 0 || count.value > openInterest.value || count.observedAt !== openInterest.observedAt) return { status: "insufficient", reason: "comparable nonnegative contract count and positive same-report open interest required" };
  return { status: "valid", value: count.value / openInterest.value };
}

export function compareInflationRates(earlier: Measure | null, later: Measure | null): Result {
  if (!earlier || !later || earlier.unit !== "year-over-year-percent" || later.unit !== earlier.unit || !Number.isFinite(earlier.value) || !Number.isFinite(later.value) || later.observedAt <= earlier.observedAt) return { status: "insufficient", reason: "two ordered, comparable year-over-year inflation rates required; CPI index levels are insufficient" };
  return { status: "valid", value: later.value - earlier.value };
}

export function competingExplanations(explanations: string[], unresolved: string) {
  if (explanations.length < 2 || explanations.some((value) => !value.trim()) || !unresolved.trim()) throw new Error("two explanations and an unresolved reason required");
  return { explanations: [...explanations], unresolved };
}

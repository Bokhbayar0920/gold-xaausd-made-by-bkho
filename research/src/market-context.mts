// Phase 08.2: offline, XAUUSD-only HISTORICAL market context for education. Keeps technical, fundamental, sentiment and
// intermarket observations separate, each with source, timestamps and limitations. A snapshot "as of" time t contains only
// observations whose availableAt <= t, so later information cannot enter a replay. Missing data is explicit, never filled in.
// Conflicting observations are listed, never netted into a verdict. No signals, entries, exits or parameters; independent of
// production signal code. Callers supply observations (synthetic or independently sourced); nothing is downloaded here.
import type { Replay } from "./replay.mts";

export const CATEGORIES = ["technical", "fundamental", "sentiment", "intermarket"] as const;
export type Category = (typeof CATEGORIES)[number];
/** Descriptive lean of ONE observation as its source states it; not advice. */
export type Lean = "bullish" | "bearish" | "neutral";

export interface Observation {
  category: Category;
  /** e.g. "real-yield-10y"; the latest available observation per (category, name, source) is used. */
  name: string;
  /** Measured value; must be null when status is "missing". */
  value: number | string | null;
  status: "available" | "missing";
  lean?: Lean;
  /** Where it came from (provider, publication or derivation). */
  source: string;
  /** UTC seconds the measured event/period refers to. */
  observedAt: number;
  /** UTC seconds it became publicly knowable (release or revision time). >= observedAt. For "missing": when the gap became known. */
  availableAt: number;
  /** Known weaknesses: revisions, lag, sampling, proxy quality. */
  limitations: string[];
}

export interface Conflict {
  scope: Category | "cross-category";
  bullish: string[];
  bearish: string[];
}

export interface ContextSnapshot {
  asOf: number;
  /** Per category: the latest known observation per name, plus explicit missing entries for expected names with no data. */
  categories: Record<Category, Array<Observation | { category: Category; name: string; status: "missing"; reason: string }>>;
  /** Disagreements among available leans. Descriptive only: no net direction is computed. */
  conflicts: Conflict[];
}

export interface MarketContext {
  asOf(t: number): ContextSnapshot;
  /** Snapshot at the replay's current close time; before the first step everything expected is missing. */
  atReplay(replay: Replay): ContextSnapshot;
}

function check(o: Observation): void {
  if (!CATEGORIES.includes(o.category)) throw new Error(`unknown category: ${o.category}`);
  if (!o.name || !o.source) throw new Error("observation needs a name and a source");
  if (!Number.isFinite(o.observedAt) || !Number.isFinite(o.availableAt)) throw new Error(`${o.name}: timestamps must be finite`);
  if (o.availableAt < o.observedAt) throw new Error(`${o.name}: availableAt precedes observedAt`);
  if (o.status === "missing" ? o.value !== null : o.value === null || (typeof o.value === "number" && !Number.isFinite(o.value))) {
    throw new Error(`${o.name}: value must be null exactly when missing, and numbers must be finite`);
  }
  if (!Array.isArray(o.limitations)) throw new Error(`${o.name}: limitations must be a list`);
}

/** @param expected names that should have data in each category; absent ones are reported as missing, not skipped. */
export function createMarketContext(observations: Observation[], expectedNames: Partial<Record<Category, string[]>> = {}): MarketContext {
  const expected: Partial<Record<Category, string[]>> = {};
  for (const cat of CATEGORIES) if (expectedNames[cat]) expected[cat] = [...expectedNames[cat]!]; // private copy
  observations.forEach(check);
  const all = observations.map((o) => ({ ...o, limitations: [...o.limitations] })); // private copy

  function asOf(t: number): ContextSnapshot {
    const categories = { technical: [], fundamental: [], sentiment: [], intermarket: [] } as ContextSnapshot["categories"];
    for (const cat of CATEGORIES) {
      const latest = new Map<string, Observation>(); // keyed by name + source: independent sources are never merged
      for (const o of all) {
        if (o.category !== cat || !(o.availableAt <= t)) continue; // future (or NaN time) information is unreachable
        const key = JSON.stringify([o.name, o.source]);
        const cur = latest.get(key);
        if (!cur || o.availableAt >= cur.availableAt) latest.set(key, o);
      }
      const byKey = (o: Observation) => JSON.stringify([o.name, o.source]);
      for (const o of [...latest.values()].sort((a, b) => (byKey(a) < byKey(b) ? -1 : byKey(a) > byKey(b) ? 1 : 0))) categories[cat].push({ ...o, limitations: [...o.limitations] });
      for (const name of expected[cat] ?? []) {
        if (![...latest.values()].some((o) => o.name === name)) categories[cat].push({ category: cat, name, status: "missing", reason: "no observation available at this time" });
      }
    }
    const leans = (list: ContextSnapshot["categories"][Category], lean: Lean) =>
      list.filter((o): o is Observation => o.status === "available" && "lean" in o && o.lean === lean).map((o) => o.name).sort();
    const conflicts: Conflict[] = [];
    for (const cat of CATEGORIES) {
      const bullish = leans(categories[cat], "bullish");
      const bearish = leans(categories[cat], "bearish");
      if (bullish.length && bearish.length) conflicts.push({ scope: cat, bullish, bearish });
    }
    const all4 = CATEGORIES.flatMap((c) => categories[c]);
    const bullish = leans(all4, "bullish");
    const bearish = leans(all4, "bearish");
    const crosses = CATEGORIES.some((a) => leans(categories[a], "bullish").length && CATEGORIES.some((b) => b !== a && leans(categories[b], "bearish").length));
    if (crosses) conflicts.push({ scope: "cross-category", bullish, bearish });
    return { asOf: t, categories, conflicts };
  }

  return { asOf, atReplay: (r) => asOf(r.now() ?? -Infinity) };
}

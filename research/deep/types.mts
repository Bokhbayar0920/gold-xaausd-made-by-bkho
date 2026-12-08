// Deep Research Engine: the shared output contract of every analyzer module. Descriptive only: a module reports what the
// closed bars and dated records known at `asOf` show, what is missing, and which book convention (if any) a label restates.
// No module returns a forecast, a score, a signal or a forward return.

/** A rule of thumb a module restates. `evidence` is what the SOURCE offers for it (the vault records books as draft). */
export interface Convention {
  /** Short name of the label or threshold. */
  name: string;
  /** Vault note and book position, e.g. "Oscillators; Murphy ch. 10, pdf pp. 222-233". The vault itself is marked draft. */
  source: string;
  /** The vault's tag for the claim. */
  tag: "Opinion · descriptive" | "Opinion · predictive claim" | "Evidence, method" | "Interpretation" | "Evidence, institutional";
  /** What the source gives for it: no frequencies, samples or benchmarks means "none". */
  evidence: "none in the source" | "cited, unverified here" | "method only";
  /** How this engine uses it. Predictive claims are never used as predictions. */
  use: "descriptive label only" | "formula only" | "restated live-engine constant";
}

export type ModuleStatus = "ok" | "partial" | "missing" | "withheld-terms";

export interface ModuleResult<F> {
  module: "technical" | "regime" | "volume" | "microstructure" | "fundamental" | "intermarket" | "sentiment" | "quantitative";
  /** The as-of instant (UTC, ISO). Everything below was knowable at it. */
  asOfUtc: string;
  status: ModuleStatus;
  facts: F;
  /** What could not be computed or is not available, in words. Missing is never filled. */
  missing: string[];
  caveats: string[];
  conventions: Convention[];
}

export const iso = (epochSec: number): string => new Date(epochSec * 1000).toISOString();

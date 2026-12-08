/** Shapes of the fixed display copy of the Deep Research Engine historical report (lib/deep-research-data.json). Types only. */

export interface DeepSource { id: string; registryStatus: string }

/** One module's result at one as-of time (and, for the per-timeframe modules, one timeframe). Facts are an allowlisted projection. */
export interface DeepSection {
  status: "ok" | "partial" | "missing" | "withheld-terms";
  facts: Record<string, unknown> | null;
  missing: string[];
  caveats: string[];
  sources: DeepSource[];
}

export interface DeepConflict { id: string; rule: string; observed: Record<string, unknown> }
export interface DeepMissing { module: string; text: string; scopes: string[] }
export interface DeepIntegrity { asOfAtOrBeforeCut: boolean; everyBarClosedByAsOf: boolean; latestBarCloseUtc: string | null; reserveRead: boolean; revisedVintagesUsed: boolean; sentimentAvailableByAsOf: boolean }

export interface DeepAnchor {
  asOfUtc: string;
  why: string;
  integrity: DeepIntegrity;
  technical: Record<string, DeepSection>;
  regime: Record<string, DeepSection>;
  volume: Record<string, DeepSection>;
  microstructure: Record<string, DeepSection>;
  intermarket: Record<string, DeepSection>;
  fundamental: DeepSection;
  sentiment: DeepSection;
  quantitative: DeepSection;
  conflicts: DeepConflict[];
  missing: DeepMissing[];
  knowledgeConflictIds: string[];
}

export interface DeepQuote { holder: string; text: string; file: string }
export interface DeepFamily { id: string; title: string; doc: string; gateVerdict: string; quotes: DeepQuote[]; resultFiles: { file: string; sha256: string }[] }
export interface DeepKnowledgeConflict { id: string; topic: string; modules: string[]; positions: DeepQuote[]; treatment: string }
export interface DeepConvention { name: string; source: string; tag: string; evidence: string; use: string }
export interface DeepRegistrySource { id: string; kind: string; status: string; reason: string; modules: string[]; caveats: string[] }

export interface DeepCensus {
  rule: string;
  firstDayUtc: string | null;
  lastDayUtc: string;
  days: number;
  daysWithAnyConflict: number;
  integrityFailures: number;
  /** key: "<module>/<timeframe>" or a module name; value: days per status. */
  statusDays: Record<string, Record<string, number>>;
  conflictDays: Record<string, number>;
}

export interface DeepResearchData {
  meta: { notice: string; provenance: string; purpose: string; cutUtc: string; writtenOn: string; reportSha256: string; anchorCount: number };
  anchors: DeepAnchor[];
  conventions: Record<string, DeepConvention[]>;
  regimeConstants: Record<string, number>;
  quantitativeStandards: { requirement: string; source: string; state: string }[];
  priorEvidence: { note: string; families: DeepFamily[]; status: { id: string; quote: DeepQuote }[] };
  knowledgeConflicts: DeepKnowledgeConflict[];
  knownAbsent: string[];
  registry: { counts: Record<string, number>; sources: DeepRegistrySource[] };
  census: DeepCensus;
}

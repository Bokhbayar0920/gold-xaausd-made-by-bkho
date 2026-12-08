// Deep Research Engine, P4: the prior evidence of this project, recorded as VERDICTS AND POINTERS (document, result file, gate verdict
// in words, verbatim sentences). No performance figure is copied here. tests/deep-p4.test.mts checks that every quoted sentence occurs in
// its cited repository file (whitespace-normalised) and that every cited result file hashes to the value in the report. This file is
// data: the prose quotes words such as "outcome"; the static word scan covers the assembler, conflict and quantitative CODE, not this.

export interface Quote {
  /** Who holds the position (a book via a repository document, or a project evaluation). */
  holder: string;
  /** A sentence copied verbatim from `file` (whitespace-normalised on comparison). */
  text: string;
  /** Repository-relative path of the document that contains the sentence. */
  file: string;
}

export interface PriorFamily {
  id: string;
  title: string;
  /** The document that reports it. */
  doc: string;
  /** Result files the document cites; hashed in the report. Empty when the file is not frozen. */
  resultFiles: string[];
  gateVerdict: string;
  quotes: Quote[];
}

const HISTORY = "docs/research/complete-project-history-and-assessment.md";
const LIVE = "docs/research/live-rules-evaluation.md";
const BOOKS = "docs/research/book-strategies-evaluation.md";
const CROSS = "docs/research/cross-market-evaluation.md";
const FORWARD = "evaluation/forward/FORWARD_PROTOCOL.md";
const ARCH = "docs/research/deep-research-engine-architecture.md";

export const PRIOR_FAMILIES: PriorFamily[] = [
  {
    id: "phase03-protocol-v2",
    title: "Strict Trend and Range simulation (six groups, protocol v2, frozen)",
    doc: HISTORY,
    resultFiles: ["research/reports/evaluation.json"],
    gateVerdict: "no improvement in strategy performance demonstrated; the frozen simulation is unchanged by later phases",
    quotes: [{ holder: "project assessment", text: "No improvement in actual strategy outcome performance has been demonstrated.", file: HISTORY }],
  },
  {
    id: "live-rules",
    title: "Live engine rules, predeclared evaluation on 2010-2024",
    doc: LIVE,
    resultFiles: ["evaluation/reports/live-rules-results.json", "evaluation/reports/live-rules-diagnostics.json"],
    gateVerdict: "no edge found; the book-sourced filter family failed its confirmation; the 1D observation is a hypothesis only",
    quotes: [
      { holder: "project evaluation", text: "No edge was found.", file: LIVE },
      { holder: "project evaluation", text: "It is a hypothesis for a forward (incubation) test, not a finding.", file: LIVE },
      { holder: "project evaluation", text: "A new idea needs a new written protocol and fresh data, otherwise further searching on this history is data mining (Aronson, ch. 6).", file: LIVE },
    ],
  },
  {
    id: "book-strategies",
    title: "Nine-book strategies tested one by one (six recipes plus one lead)",
    doc: BOOKS,
    resultFiles: ["evaluation/reports/book-strategies-results.json", "evaluation/reports/book-strategies-lead.json"],
    gateVerdict: "no recipe passed its gate; the one lead was neither confirmed nor refuted",
    quotes: [
      { holder: "project evaluation", text: "No strategy passed; S3 (2021-2024) was therefore not opened for any of them.", file: BOOKS },
      { holder: "project evaluation", text: "Reading: not confirmed, not refuted.", file: BOOKS },
    ],
  },
  {
    id: "l3b-cross-market",
    title: "The perfect-order lead checked on four other markets",
    doc: CROSS,
    resultFiles: ["evaluation/reports/cross-market-results.json"],
    gateVerdict: "both hypotheses failed their gate (result table of the document)",
    quotes: [
      { holder: "project evaluation", text: "selection luck among the seven gold runs", file: CROSS },
      { holder: "project evaluation", text: "expect it to fail", file: CROSS },
    ],
  },
  {
    id: "forward-ledger",
    title: "Forward ledger of the nine-book strategies and the live rules",
    doc: FORWARD,
    resultFiles: [],
    gateVerdict: "no result: a ledger, not a result (a live-updating file, so it is not hashed)",
    quotes: [{ holder: "protocol", text: "The reserve is not evaluated by this test.", file: FORWARD }],
  },
];

/** State facts about the evidence base that bound every conclusion. */
export const PRIOR_STATUS: Array<{ id: string; quote: Quote }> = [
  { id: "reserve-exposed", quote: { holder: "project assessment", text: "The reserve was exposed during Phase 08.6 and is no longer a pristine holdout.", file: HISTORY } },
  { id: "no-independent-data", quote: { holder: "project assessment", text: "An independently sourced historical XAUUSD dataset has not passed admission.", file: HISTORY } },
];

export interface KnowledgeConflict {
  id: string;
  topic: string;
  /** Modules whose output the disagreement bears on. */
  modules: string[];
  positions: Quote[];
  /** How the engine treats it. Always "listed, not netted". */
  treatment: "listed, not netted";
}

export const KNOWLEDGE_CONFLICTS: KnowledgeConflict[] = [
  {
    id: "K1-intermarket",
    topic: "Intermarket co-movement: a standing relation, or unstable and not significant after correction",
    modules: ["intermarket"],
    positions: [
      { holder: "Murphy (vault note Intermarket Analysis)", text: "Murphy's dollar-commodity-bond chain is an opinion", file: ARCH },
      { holder: "Aronson ch. 9", text: "Aronson found none of 6,402 rules significant after data-mining correction", file: ARCH },
      { holder: "Donnelly ch. 8", text: "Donnelly says correlations are unstable", file: ARCH },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K2-volume",
    topic: "Volume confirmation rules versus what the sources actually show",
    modules: ["volume"],
    positions: [
      { holder: "Murphy ch. 7 (vault)", text: "Murphy's volume and open-interest rules are opinions with no frequencies or samples", file: ARCH },
      { holder: "Aronson (vault)", text: "Aronson's volume result is a stock cross-section, not a chart rule", file: ARCH },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K3-adx-bands",
    topic: "Lien's ADX bands as a regime label versus the project's own finding on a higher-chart ADX filter",
    modules: ["regime", "technical"],
    positions: [
      { holder: "Lien ch. 8 (via STRATEGY_RULES.md)", text: "ADX bands (Lien ch. 8, Table 8.2 via `STRATEGY_RULES.md`)", file: ARCH },
      { holder: "project live-rules evaluation", text: "did not improve results", file: LIVE },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K4-indicator-lengths",
    topic: "Indicator lengths used as labels have no evidence behind them, and part of the technical source was not read",
    modules: ["technical"],
    positions: [
      { holder: "architecture section 12", text: "lengths (14/20/50) have no evidence", file: ARCH },
      { holder: "architecture section 12", text: "Murphy ch. 11, 12, 14, 16, 18 unread", file: ARCH },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K5-sentiment",
    topic: "Futures positioning versus sentiment, and contrary-opinion claims",
    modules: ["sentiment"],
    positions: [
      { holder: "Donnelly ch. 9 (vault)", text: "futures positioning is not OTC sentiment", file: ARCH },
      { holder: "architecture section 12", text: "contrary-opinion claims are opinions", file: ARCH },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K6-clock",
    topic: "Friday closes and Sunday opens disagree about the broker clock in the DST-calendar weeks before 2021",
    modules: ["regime", "technical", "volume", "microstructure", "intermarket"],
    positions: [
      { holder: "architecture section 10", text: "so Friday closes and Sunday opens disagree about the clock in those weeks", file: ARCH },
      { holder: "architecture section 10", text: "Unresolved: which one reflects the server clock", file: ARCH },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K7-recipes",
    topic: "Chart-pattern recipes from the books versus the project's own tests",
    modules: ["technical"],
    positions: [
      { holder: "Murphy (double bottom objective)", text: "so it cannot meet RR >= 2 as written", file: BOOKS },
      { holder: "project evaluation", text: "With RR = 2 brackets, the book recipes tested alone behave like the old engine", file: BOOKS },
    ],
    treatment: "listed, not netted",
  },
  {
    id: "K8-vault-draft",
    topic: "Every vault record is a draft, so no book claim is verified here",
    modules: ["technical", "regime", "volume", "microstructure", "fundamental", "intermarket", "sentiment", "quantitative"],
    positions: [{ holder: "architecture section 3", text: "all records are `draft`", file: ARCH }],
    treatment: "listed, not netted",
  },
  {
    id: "K9-l3b-lead",
    topic: "The perfect-order lead: a development result, a failed confirmation and a failed cross-market check",
    modules: ["technical", "quantitative"],
    positions: [
      { holder: "book-strategies evaluation", text: "Reading: not confirmed, not refuted.", file: BOOKS },
      { holder: "live-rules evaluation", text: "It is a hypothesis for a forward (incubation) test, not a finding.", file: LIVE },
      { holder: "cross-market evaluation", text: "expect it to fail", file: CROSS },
    ],
    treatment: "listed, not netted",
  },
];

# Knowledge map

Start here. Scope: XAUUSD offline historical research and educational paper simulation.

## Project memory
- [[MAIN_GOAL]] - purpose and out-of-scope
- [[PROJECT_STATE]] - current checkpoint
- [[NEXT_TASK]] - what to do next
- [[AI_HANDOFF]] - Claude Code / Codex handoff
- [[STRATEGY_RULES]] - live setup engine rules, sources and evidence status
- `pa_monitor/README.md` - R003 price-action monitor (monitor only, UNTESTED): frozen rules `FROZEN.json`, how to run it on the VPS, what is deliberately not wired
- `evaluation/research-log/README.md` - append-only XAUUSD research log: register every idea (rules, dates, success criterion, variant count) BEFORE testing, count every variant, never edit; `log.mts status` gives the running total (74 at creation, a lower bound)

## Research reports (read only when relevant)
- [[phase-01-report]] - production signal engine review
- [[phase-02-report]] - protocol, freezes, sealed reserve (section 8)
- [[phase-03-report]] - evaluation results; section 8 is the Phase 04 closeout
- [[phase-05-root-cause-report]] - independent root-cause analysis
- [[phase-06-plan]] - educational research scope and open questions

Phase 07 is complete at aed73c9. Phase 07.1 (`market-stats`) validation is recorded in [[PROJECT_STATE]].

Phase 07.2: `research/reports/phase-07-2-year-stats.json` - all development calendar-year descriptive statistics.

Phase 07.3: `research/reports/phase-07-3-pattern-evidence.json` - development pattern frequencies, observation spans and quality.

Phase 08.1: `research/reports/phase-08-1-temporal-stability.json` - all development UTC trigger-year simulation cohorts under frozen headline assumptions.

Phase F.1: [[phase-f-1-2019-context-case-study]] - one bounded 2019 historical context snapshot, explicit missing categories, and source-limited interpretation.

Phase 08.10: [[phase-08-10-unified-2019-case-study]] - the same December 2019 technical snapshot with verified dated fundamental, real-yield, broad USD, and CFTC futures context; no predictive or causal claim.

Phase 10.2: [[phase-10-2-applied-historical-journal]] - five predeclared chronological checkpoints and an annotated vault-compatible journal export from the guarded December 2019 replay.

Phase 11.1: [[phase-11-1-context-evaluation]] - prespecified descriptive coverage, traceability, freshness, availability and missing-evidence comparison at the same five checkpoints.

Phase 12.1: [[phase-12-1-independent-data-protocol]] - prespecified admission checks and the documented blocker for a genuinely independent XAUUSD source.

Phase 12.2: [[phase-12-2-source-admission]] - metadata-only Sepaul dataset admission decision and remaining upstream provenance/permission blockers.

Phase 13.1: [[phase-13-1-simulation-comparison]] - frozen Phase 03 simulation metrics versus later descriptive research, with current full-period recomputation explicitly unavailable.

Applied reasoning: [[applied-reasoning-experiment]] - seven non-trading hypotheses scored against four guarded December 2019 replay checkpoints with explicit non-blind and missing-evidence limits.

Phase 14.1: [[phase-14-1-reasoning-process]] - reusable educational evidence and measurement checks validated on synthetic context fixtures only.

Phase 15.1: [[phase-15-1-comparative-reasoning]] - matched-input comparison of prior final judgments and corrected reasoning checks; no measured gain in two reviewed cases.

Phase 18.1: [[phase-18-1-fictional-simulation]] - one fixed, fictional, money-free arithmetic exercise on costs, sequence, sample size and uncertainty.

Live rules evaluation: [[live-rules-evaluation]] - predeclared offline evaluation of the live engine (development period only): no edge, wider stops did not cut stop-outs, detectors indistinguishable from random entries.
Book strategies evaluation: [[book-strategies-evaluation]] - the nine PDFs' trade recipes tested one by one under a predeclared protocol: none passed; one unconfirmed lead (perfect order with its own exit).
Forward test protocol: `evaluation/forward/FORWARD_PROTOCOL.md` - predeclared forward ledger for the book strategies (primary L3B), freeze 2026-12-09, verdict only at n >= 50 per track; status in `evaluation/reports/forward-status.json`.
Cross-market evaluation: [[cross-market-evaluation]] - the perfect-order lead on EURUSD/GBPUSD/USDJPY/XAGUSD: both hypotheses failed; the gold lead is most likely luck.
Deep Research Engine architecture: [[deep-research-engine-architecture]] - design plus P1-P3 results (clock checks, analyzers, VPS plan): eight descriptive modules (technical, fundamental, intermarket, volume, microstructure, sentiment, regime, quantitative), development-period data counts, UTC/DST rules, phases; Phase P1 (registry, gate, loaders, weekly-open test) implemented in `research/deep/`.
Deep Research Engine data sources: [[deep-data-sources-study]] - CFTC and ALFRED additional data from official pages (sources, quality, usability; verbatim FRED and CFTC terms, FRED storage/ML restriction); nothing downloaded.

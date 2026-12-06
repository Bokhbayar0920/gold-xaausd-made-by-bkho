# Phase 13.1 — Frozen simulation versus later descriptive research

Scope: educational, money-free artifact comparison. The Phase 03 committed evaluator, protocol-v2 execution/statistics modules, runner and `evaluation.json` have no committed diff from Phase 03 commit `ebdbe39` to the current checkout. Phase 08–12 added descriptive context, guarded replay presentation, journal, and source-admission work; none is an input to the frozen evaluator. The existing synthetic evaluation suite passed 26/26. Phase 05 previously reproduced all 288 cost-scenario summaries and six headline summaries exactly. This is evidence of preserved implementation/artifacts, **not a fresh full-period outcome run**.

Frozen headline assumptions: development first-observed MetaQuotes-Demo bid history, next-open fill, $0.30/oz spread, $0.10/oz adverse slippage on fills and stop exits, $0.07/oz round-trip commission, 400-bar horizon. Six chart groups overlap and are not pooled. `R` is a modeled per-observation risk unit; drawdown is a cumulative sum-R path, not an account drawdown.

| Frozen group | Resolved | Win rate | Profit factor | Expectancy R | Max sum-R drawdown |
|---|---:|---:|---:|---:|---:|
| Strict Trend H1 | 224 | 25.00% | 0.6811 | -0.2497 | 55.9329 |
| Strict Trend 30m | 119 | 20.17% | 0.5398 | -0.3796 | 48.1599 |
| Strict Trend 15m (limited) | 72 | 26.39% | 0.8080 | -0.1484 | 13.9371 |
| Range H1 | 156 | 22.44% | 0.9322 | -0.0542 | 30.3620 |
| Range 30m | 122 | 15.57% | 0.4894 | -0.4442 | 62.5148 |
| Range 15m (limited) | 41 | 21.95% | 0.5996 | -0.3312 | 15.6296 |

These numbers remain exactly the **recorded** Phase 03 headline values because the committed JSON and calculation modules are unchanged. A current full-period recomputation under identical assumptions is **unavailable** through the approved guard: its verified candle artifact is a bounded pre-2020 H1 prefix, not the original multi-timeframe development history. The mixed raw files and exposed reserve were not opened. Thus no new trade-count, win-rate, profit-factor, expectancy, drawdown, or transaction-cost delta was measured. No demonstrated simulation improvement or regression follows from Phase 08–12; the demonstrated change is richer, chronologically gated description of historical context. Source timing, quote vintage, demo-feed cost assumptions, overlapping samples, non-blind prior exposure and the EXPOSED reserve limit any broader claim.

Sources: [Phase 03 report](phase-03-report.md), [Phase 05 exact reproduction and corrections](phase-05-root-cause-report.md), frozen `research/reports/evaluation.json`, `research/src/evaluation.mts`, `execution2.mts`, `stats.mts`, and the synthetic `tests/research-evaluation.test.mts`. Vault [[Historical Simulation Integrity]] (Aronson 2007 ch. 1 pp. 29–30; Davey 2014 ch. 11 pp. 93–101) and [[Phases 03-08 - Simulation and Temporal Observation]] supply methodological cautions, not independent XAUUSD outcome evidence.

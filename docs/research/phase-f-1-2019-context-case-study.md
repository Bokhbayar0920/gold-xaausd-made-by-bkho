# Phase F.1 — XAUUSD historical context case, 2019-12-31

**Scope:** Offline educational description of one MetaQuotes-Demo, bid-based H1 history. This is a retrospective data case, not a 2019 decision record or an independent market-price verification. No strategy was run.

## Sources and method

- Source: `research/data/raw/H1.json` (metadata says fetched 2026-12-04); cutoff: 2020-01-01 00:00 UTC, earlier than the project development cutoff of 2024-05-12. A read-only, in-memory prefix of the JSON ended at 2020-04-21 server time, before any sealed period. The existing `serverOffsetHours` and `walkContext`/`createReplay`/`describeMarket` workflow produced one snapshot after 59,229 completed H1 candles, using the latest 500 completed candles for technical measures. No external observations were supplied. See `research/src/time.mts`, `context-replay.mts`, `replay.mts`, and `market-context.mts`.
- Cross-check: the snapshot time, 2019-12-31 19:00 UTC, equals `research/reports/phase-07-2-year-stats.json`, `blocks[year=2019].lastCloseUtc`. The committed year report is descriptive and covers 5,871 H1 candles and 5,613 within-run returns. No previous audit or simulation was repeated.

## Observations and explanations

- **Recorded feed observations [Evidence]:** At the final 2019 completed bar, the latest-500-candle context reported log-return standard deviation **0.00110985**, mean range/close **0.00146920**, lag-1 return autocorrelation **−0.04849**, and **22 gaps**. The year report separately gives 2019 within-run return SD **0.00154003** and lag-1 absolute-return autocorrelation **0.26468**. The two SDs use different windows and should not be read as conflicting estimates. Gaps include scheduled closures; neither statistic is a forecast.
- **Evidence-supported process explanation [Interpretation]:** The snapshot is bounded by completed candle times, while `market-context.mts` marks absent expected observations as missing. This explains why the report can describe prices and dispersion without explaining their economic causes. The raw file's 2026 extraction date means exact 2019 data-vintage equivalence remains unverified. The separate Trading Knowledge vault's *Historical Simulation Integrity* note summarizes the related source limitations: Davey, *Building Winning Algorithmic Trading Systems* (2014), ch. 11, pp. 93–101; Aronson, *Evidence-Based Technical Analysis* (2007), ch. 1, pp. 29–30.
- **Competing hypotheses [Hypothesis]:** Real-rate changes, inflation expectations, pessimism, U.S. dollar moves, news, and market microstructure could be investigated as context for 2019 price variation. The Chicago Fed's observational gold regressions report associations at annual, quarterly, and daily frequencies, but provide no causal or intraday OTC attribution for this snapshot ([Barsky et al., *What Drives Gold Prices?*, 2021, figs. 4–6](https://www.chicagofed.org/publications/chicago-fed-letter/2021/464); separate vault note *Gold Macroeconomic Associations*). No one hypothesis is supported by this case.
- **Missing information:** The snapshot explicitly reports `economic-calendar` and `real-yield` under fundamental, `positioning` under sentiment, and `usd-index` under intermarket as **missing**. Their historical release/vintage times, quote-source comparability, contemporaneous spread/ask, and broker fills were not verified. The current-vintage DFII10 file in Phase 08.4 has no verified availability dates and was excluded.

## What the vault adds

The year report quantifies dispersion; the vault adds a check on **what those numbers can support**: page-cited look-ahead and feed limitations, the gold study's frequency and causal limits, and the prior lesson to keep arithmetic or replay correctness separate from economic explanation (`Experience Memory/Phases 01-08 - Historical Research Memory.md`; `Mistakes and Lessons/Phase 03-05 - Lessons from Failed Explanations.md`). An empty context category is a documented evidence gap, not a neutral reading. This case supplies no fundamental, sentiment, intermarket, profitability, or predictive finding.

*Educational historical research; not trading advice.*

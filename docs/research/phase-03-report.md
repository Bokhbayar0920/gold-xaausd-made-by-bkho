# Phase 03 report: historical research evaluation

Written for: the project team deciding what the first historical results do and do not say.

**Every number in this report is an offline historical simulation** of the frozen strategies on a MetaQuotes-Demo history (bid bars, no verified spread or commission series). **It is not verified live trading performance, not a forecast, and not the public track record.** No production file, Premium alert, public track record or website screen was touched; no strategy, indicator, filter or parameter was added or tuned; nothing was optimised. The owner's uncommitted `mt5_bridge/*` changes are untouched.

## 1. Simulation correctness audit (before any outcome was computed)

The Phase 02 execution module (`execution.mts`, protocol v1) was audited line by line. Four accounting problems were found. Protocol v1, `execution.mts` and every Phase 02 artifact were **left byte-for-byte unchanged** (tests pin their hashes); the corrections live in a new, versioned **protocol v2** (`protocol2.mts`, `execution2.mts`), frozen in `research/reports/protocol-v2.json` **before the evaluation was run** (`outcomesComputedBeforeFreeze: false`).

| # | Problem in v1 | v2 correction | Hand-calculated test |
|---|---|---|---|
| 1 | **No commission.** Only spread and slippage were charged. | Round-turn commission in dollars per ounce, a grid that includes 0 (spread-only account) and 0.07 (USD 7 per 100-oz lot, ECN-style, **unverified**). Charged on every filled trade, wins and losses. | win `(2.30 - 0.07) / 1.3`, loss `(-1.30 - 0.07) / 1.3` |
| 2 | **Gap beyond the stop.** A stop exited at the stored stop (less slippage) even when a bar *opened* beyond it, so a gap loss was booked as exactly -1R. | A bar that opens beyond the stop exits at that open (bid for a long, ask = bid + spread for a short). A favourable open beyond the target fills the limit at the open. | long gap open 97.5: `(97.5 - 100.3) / 1.3 = -2.154R` (v1: -1R); short gap ask 106.3: `(104 - 106.3) / 1.3`; with 0.10 slippage `(97.4 - 100.4) / 1.3` |
| 3 | **"No-fill" on next-open gaps.** A market entry that gapped past the stop or the target was dropped. That silently removed gap *losers* and gap *winners* from the sample: a selection effect, not a cost. | Entries are market orders and always fill. A fill already beyond the stop is stopped on that bar at its open (a small loss of about the spread); one beyond the target is closed at the open. | fill 97.8, exit 97.5: `-0.3 / 1.3`; fill 103.3, exit 103: `-0.3 / 1.3` (v1: both "no-fill") |
| 4 | **Sealed-period boundary and unresolved handling.** A next-open fill could read a bar that closes after the seal cut; a setup whose bars simply ran out was reported "open". | A fill bar that closes after the cut, or does not exist, gives **censored**; a setup whose data ends before it resolves is **censored**; **open** means only "still unresolved after the 400-bar horizon with data available", reported with a mark-to-market sensitivity and never counted as a win or loss. | fill bar closing after the cut is censored; result identical with and without the sealed bars appended; a zero-risk record is `invalid` |

How unresolved, censored and unfilled observations are treated in the results: **resolved** (target or stop) trades feed every statistic; **open** trades are counted and shown in a separate mark-to-market sensitivity; **censored** and **invalid** trades are counted and excluded; there is no "unfilled" state in v2 (entries always fill). In this run: open 0, censored 0, invalid 0 in every cell (so these rules did not change any number here, but they are tested and will matter for other data).

Not modelled (disclosed): overnight swap/financing, requotes, partial fills, news-time spread widening, the real execution latency between the trigger-bar close and a human or bot acting on it (next-open assumes the order fills at the next bar's open). Costs are developer assumptions on a demo feed.

## 2. Method

* **Sample:** `development` segment (trigger bar closed before **2024-05-12 00:00 UTC**) and `first-observed` class only, from the immutable Phase 02 ledgers (chain verified and hash-checked against the index before use). Closure-delayed and retrospective setups are excluded, as the Phase 02 protocol states.
* **Data access:** the raw history is passed through `developmentSeries()` immediately after loading; bars from the sealed period are dropped there and never reach the simulator (a guard throws if they would, and a test shows a result is identical with or without sealed bars).
* **Charts evaluated:** 1H and 30m as the main results; **15m separately with a warning**; **1m, 5m and every sealed-period outcome were not evaluated.** Strict Trend and Range are reported separately.
* **Strategies:** the frozen ledger records, exactly as first shown (levels priced at the pinned 0.30 spread). No filter, no re-selection, no parameter change.
* **Trade:** market entry at the next bar's open (`next-open`), long at ask, short at bid, stop and target tested on the bid (short: bid + spread), stop wins a tie, 400-bar horizon, R measured against the displayed risk `|entry - stop|`.
* **Headline cost scenario**, fixed before any outcome: spread 0.30, slippage 0.10 (fills and stop exits), commission 0.07 per ounce, `next-open`. The **full grid** (spread 0.15/0.30/0.50/1.00 x slippage 0/0.10/0.25 x commission 0/0.07 x fill trigger-close/next-open = 48 scenarios per cell) is in `research/reports/evaluation.json`.
* **Uncertainty:** 95% percentile intervals from a cluster bootstrap (2000 repetitions, fixed seed) that resamples whole UTC calendar weeks, not single trades, because trades in the same week are not independent. Wilson interval for the win rate. A cell with fewer than 30 resolved trades gets counts and a distribution only.
* **Drawdown** is the largest peak-to-trough fall of the cumulative R of resolved trades in the order they closed. Trades overlap, so it is a sum-of-R path, **not** an account drawdown and not a risk figure for any position size.
* **No pooling.** The charts overlap in time; no number is summed or averaged across them. Overlap at the headline scenario (share of a lower chart's trades that open while a same-side trade of the next higher chart is open): Strict Trend 30m-in-1H 18.5%, 15m-in-30m 15.3%; Range 8.2% and 7.3%. Within a chart, successive setups can also be near-duplicates, which the week-cluster interval partly absorbs.

## 3. Findings (headline scenario; offline historical simulation)

Resolved = target or stop. Open, censored and invalid were 0 in every cell. "Gap exits" are stops or targets resolved by an open beyond the level; in every cell all of them were losses beyond 1R except one in Strict Trend 15m.

| Engine / chart | development first-observed | resolved | target | stop | win rate (95% Wilson) | expectancy R (95% week-cluster) | profit factor (95%) | max drawdown (sum-R) | total R | gap exits |
|---|---|---|---|---|---|---|---|---|---|---|
| Strict Trend 1H | 224 | 224 | 56 | 168 | 25.0% (19.8-31.1) | **-0.25** (-0.45 to -0.06) | 0.68 (0.48-0.92) | 55.9 | -55.9 | 5 |
| Strict Trend 30m | 119 | 119 | 24 | 95 | 20.2% (13.9-28.3) | **-0.38** (-0.64 to -0.09) | 0.54 (0.29-0.86) | 48.2 | -45.2 | 2 |
| Range 1H | 156 | 156 | 35 | 121 | 22.4% (16.6-29.6) | -0.05 (-0.35 to +0.26) | 0.93 (0.57-1.40) | 30.4 | -8.5 | 1 |
| Range 30m | 122 | 122 | 19 | 103 | 15.6% (10.2-23.1) | **-0.44** (-0.69 to -0.17) | 0.49 (0.28-0.76) | 62.5 | -54.2 | 1 |
| *Strict Trend 15m, LIMITED SAMPLE* | 72 | 72 | 19 | 53 | 26.4% (17.6-37.6) | -0.15 (-0.55 to +0.30) | 0.81 (0.37-1.48) | 13.9 | -10.7 | 2 |
| *Range 15m, LIMITED SAMPLE* | 41 | 41 | 9 | 32 | 22.0% (12.0-36.7) | -0.33 (-0.72 to +0.14) | 0.60 (0.23-1.18) | 15.6 | -13.6 | 1 |

Distribution (Strict Trend 1H, headline): median -1.00R, 5th percentile -1.11R, 95th percentile +2.16R; 118 trades between -1.05R and -0.5R, 47 between -1.5R and -1.05R (stops plus costs), 3 below -1.5R (gap losses among them), 54 above +2R. The shape is the usual one for a low-win-rate, high-reward-multiple design: many small losses, a few large wins. Full quantiles and histograms for every cell are in `evaluation.json`.

Sensitivity to cost (expectancy R, next-open, no commission unless stated; from the full grid):

| Engine / chart | spread 0.15 | spread 0.30 | spread 1.00 + slip 0.25 + comm 0.07 |
|---|---|---|---|
| Strict Trend 1H | -0.17 | -0.20 | -0.43 |
| Strict Trend 30m | -0.31 | -0.32 | -0.55 |
| Strict Trend 15m | -0.07 | -0.09 | -0.35 |
| Range 1H | **+0.09** | +0.01 | -0.33 |
| Range 30m | -0.35 | -0.36 | -0.65 |
| Range 15m | -0.22 | -0.24 | -0.66 |

### What these results do and do not say

* In this simulation, on this demo history, in the development period, **the headline expectancy is negative in all six cells**, and the 95% interval excludes zero for Strict Trend 1H, Strict Trend 30m and Range 30m. Range 1H is statistically indistinguishable from zero at the headline cost; its point estimate is slightly positive in 10 of its 48 grid scenarios (all with spread 0.15, or spread 0.30 with no slippage and no commission), and none of those intervals excludes zero (see section 8).
* The ranking of costs is robust: every extra cost lowers expectancy, and the risk per trade is small (about USD 1.3), so spread, slippage and commission together take a large share of one R. Cost is the dominant sensitivity in the table.
* **This is not a ranking of strategies or charts.** Cells overlap in time and data; each is a few hundred setups at most; the differences between cells are mostly inside their own intervals. No cell is better, recommended or approved by this report.
* **Nothing here establishes, or makes likely, future profitability.** The development period was also the period used to look at the data in Phase 01 (counts and audits, never outcomes before this report). The results were produced **once**, with parameters frozen before they were seen. They must not be used to tune anything on the same data; any change to the strategies or costs is a new protocol version and must be evaluated on the sealed period only once, as documented in the Phase 02 report.

## 4. Sample limitations

* Development samples: Strict Trend 1H 224, 30m 119; Range 1H 156, 30m 122. **15m: 72 and 41, a limited sample**: intervals are wide enough to include both clearly negative and clearly positive expectancy; read the counts, not the point estimates.
* 1m and 5m were not evaluated: they have no development data (their whole history lies after the cut) and may only be opened once, on the sealed period, for a design frozen first.
* 1H covers 2009-2024 and 30m/15m start later; the cells are different periods, which is another reason not to compare or pool them.
* One instrument, one demo feed, one broker server clock; two weeks in March 2012 have unresolved timestamps (Phase 02, section 3); no verified historical news calendar (the news gate was off before 2026); 17 years is one macro regime sequence, not a set of independent experiments.
* Costs are assumptions; commission and spread on a real account are unknown here; swap is not modelled.
* The seal is procedural: the sealed bars exist on disk. No sealed outcome was computed, but the sealed period's prices were looked at in Phase 01 (counts and timezone checks).
* The same setups appear in several variants of the grid; the grid is a sensitivity analysis, not 48 independent tests, and no multiple-comparison correction is applied or needed because nothing is selected from it.

## 5. Validation

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm test` | **130 tests, 130 pass, 0 fail** (Phase 02: 104; Phase 03 adds 26 in `tests/research-evaluation.test.mts`) |
| Production golden snapshot | passes unchanged; `git diff` of `lib/`, `app/`, `components/`, `tests/fixtures/` is empty |
| Frozen Phase 02 artifacts | `baseline.json`, `oos-seal.json`, `ledger-index.json`, `timezone-validation.json`, all ten ledgers, `protocol.mts`, `execution.mts`, `seal.mts`, `ledger.mts` unchanged; the protocol-v2 freeze records their hashes and a test re-checks them |
| Protocol v2 | frozen before the evaluation; `freeze-v2.mts` re-run reports `unchanged`; the evaluation refuses to run if `protocol2.mts` differs from the freeze |
| Reproducibility | `run-evaluation.mts` re-run gives a byte-identical `evaluation.json` (about 10 s, fixed bootstrap seed) |
| Scope | only 1H, 30m, 15m, development segment, first-observed records; test checks the committed evaluation has exactly these six cells, `sealedOutcomesComputed: false`, `m1m5Evaluated: false`, no pooled result; every cell accounts for each setup exactly once |
| Labelling | `evaluation.json` and `protocol-v2.json` carry the simulation notice and provenance; a test checks it |
| Isolation | the Phase 02 isolation tests (no alert, publish, database, order or public-record path; no shipped file reads `research/`) cover the new files and pass |

## 6. Files

New: `research/src/{protocol2,execution2,stats,evaluation,freeze-v2,run-evaluation}.mts`; `research/reports/{protocol-v2,evaluation}.json`; `tests/research-evaluation.test.mts`; this report.
Modified: `research/README.md` (Phase 03 section).
Unchanged: every production file, the golden snapshot, `mt5_bridge/*`, protocol v1 and all Phase 02 artifacts.

Reproduce: `freeze-v2.mts`, then `run-evaluation.mts` (needs the git-ignored raw history from `research/tools/fetch_mt5_history.py`), then `npm test`.

## 7. Readiness

The research environment can now produce consistent, cost-aware, uncertainty-bounded development-period results. **Do not act on them as a signal quality statement.** Before any further step: decide, as a human, whether the strategies are to be revised at all; if so, do it on the development period under a new protocol version, freeze the design, and only then open the sealed period once. Nothing in this report supports publishing, alerting on, or trading these setups.

## 8. Closeout (Phase 04, documentation only)

Added after review of commit `ebdbe39`. No result, protocol, ledger, baseline hash, seal or code was changed: the original evaluation (`evaluation.json`), protocol v1 and v2, the ten ledgers and the sealed reserve are exactly as committed, and the sealed period was not evaluated. Everything here is an **offline historical simulation on a demo-feed history, not verified live trading performance.**

### 8.1 No group showed a positive headline result

At the pre-declared headline scenario, **none of the six evaluated groups has a positive expectancy, and none has a profit factor above 1.** Expectancy ranges from -0.05R to -0.44R; profit factor from 0.49 to 0.93.

### 8.2 Statistically negative versus inconclusive

"Statistically negative" here means the 95% week-cluster bootstrap interval for expectancy lies entirely below zero. "Inconclusive" means the interval contains zero, so the sample can neither show a loss nor a gain; it is **not** evidence of profitability.

| Group | Headline expectancy R (95%) | Profit factor (95%) | Classification |
|---|---|---|---|
| Strict Trend 1H | -0.25 (-0.45 to -0.06) | 0.68 (0.48-0.92) | **Statistically negative** |
| Strict Trend 30m | -0.38 (-0.64 to -0.09) | 0.54 (0.29-0.86) | **Statistically negative** |
| Range 30m | -0.44 (-0.69 to -0.17) | 0.49 (0.28-0.76) | **Statistically negative** |
| Range 1H | -0.05 (-0.35 to +0.26) | 0.93 (0.57-1.40) | Inconclusive (interval spans zero; profit factor interval spans 1) |
| Strict Trend 15m (limited sample, 72) | -0.15 (-0.55 to +0.30) | 0.81 (0.37-1.48) | Inconclusive; too thin to read |
| Range 15m (limited sample, 41) | -0.33 (-0.72 to +0.14) | 0.60 (0.23-1.18) | Inconclusive; too thin to read |

Two cautions on reading this table. An inconclusive group is not "close to profitable": its point estimate is still negative, and the data cannot rule out a loss or a small gain. And the negative groups are negative **in this simulation, on this feed and cost assumption**; the intervals do not allow for model error (cost assumptions, demo data, overlapping setups), so they understate the real uncertainty.

Across the whole cost grid (288 group-scenario combinations) only 10 have a positive point estimate: all are Range 1H with a spread of 0.15, or a spread of 0.30 with no slippage and no commission, and none has an interval excluding zero (for example 0.15 / no slippage / no commission / next-open: +0.09, 95% -0.21 to +0.43). The grid is a sensitivity analysis on one fixed set of setups, not a search: nothing was selected from it, and a lone positive cell in it is not a finding.

### 8.3 What the cost scenarios do and do not measure

The cost scenarios re-price a **fixed ledger cohort**: the same first-observed setups, with the levels the engine showed at the pinned 0.30 spread, are re-run with different spread, slippage, commission and fill timing. They measure how costs change the fill, the exit and the R of those same trades.

They do **not** measure the other effects a different spread would have in a real system, because the engine was not re-run per scenario:

* The engine's own gates depend on the spread (for example its 15%-of-risk rule and the spread cap): a wider or narrower spread would make some setups appear, disappear or move their levels. Those setups are not in this cohort and are not added or removed by the grid.
* Spread that varies by time of day, news and liquidity is not modelled; one constant value is used per scenario, and the feed's own spread field is not a reliable cost series.
* Different spreads would also change which setups were first observed in time, and so the first-observed/retrospective classification.

So the grid is a cost sensitivity of a fixed cohort, not an estimate of what the strategy would do at a given real spread. Re-scanning at other spreads would be a new protocol version.

### 8.4 What has not been established

* **Production readiness has not been established.** The research is offline; no part of it was integrated with, or validated against, the production alert, publishing or execution paths, and the production findings listed in Phases 01 and 02 (for example repainting and late-appearing setups) remain open.
* **Real-world profitability has not been established.** There is no verified live or broker-statement result. The Phase 03 results are negative or inconclusive on a demo-feed history with assumed costs; even a positive simulation would not establish live profitability.
* Not evaluated and not claimed: 1m and 5m (no development data), the sealed reserve (never opened), swap/financing, a verified economic calendar, any multi-instrument or future-period behaviour.

### 8.5 Scope kept

All research stays offline and simulation-only: no live signal, alert, order or public record was produced, and nothing was deployed. No parameter was optimised and no strategy, indicator or filter was introduced. The sealed reserve remains unopened; any later use must follow a new, separately frozen protocol version and a single opening, as documented in the Phase 02 report.

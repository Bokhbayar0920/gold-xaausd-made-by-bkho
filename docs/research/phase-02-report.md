# Phase 02 report: essential research integrity

Written for: the project team deciding whether historical backtesting can start.

Scope kept: XAUUSD, Scalping and Day modes, the existing three book patterns plus Range. **No production file was changed** (`git diff` of `lib/`, `app/`, `components/`, `tests/fixtures/` is empty; the golden snapshot passes unchanged). No strategy, indicator, filter or parameter was added or tuned. No outcome was computed on real data, so no out-of-sample (or in-sample) performance was inspected. Nothing was committed, pushed or deployed. The owner's uncommitted `mt5_bridge/*` changes are untouched.

All results below describe a **simulation on a MetaQuotes-Demo history** (bid-based bars, unreliable spread field). None of it is verified real-world performance.

## 1. Corrections made (all inside `research/`)

| # | Requirement | What was done | Where |
|---|---|---|---|
| 1 | Retrospective setups and repainting | Production cannot be changed, so the research replay records each setup **once, at first sight, priced with one pinned spread ($0.30 = `SETUP_RULES.spread`)**. Each record is labelled `first-observed`, `closure-delayed` (market closed, delay above the 20-min alert window) or `retrospective` (appeared on a later poll). The primary sample is `first-observed` only | `research/src/ledger.mts`, `protocol.mts` |
| 2 | Immutable first-observed records | 10 ledgers (Strict Trend and Range x 1H/30m/15m/5m/1m), each a SHA-256 hash chain. A ledger holds first-seen levels only (no outcome). Rewriting an existing ledger with different content is refused; an identical re-run is a no-op | `research/reports/ledger/*.jsonl`, `ledger-index.json` |
| 3 | UTC and DST conversion | Re-validated against every weekly open (17 years) and against a second, UTC-anchored M5 check. See section 3 | `research/src/tz-validation.mts`, `reports/timezone-validation.json` |
| 4 | Bid/ask and cost accounting | New paper-execution module: long buys at ask, exits on bid; short sells at bid, and its stop and target are tested against bid + spread. Stop wins a tie. Slippage hurts fills and stop exits only. Next-open fills that gap through the stop or target are `no-fill`. A setup open at the seal cut is `censored`. Cost is a grid, never one number | `research/src/execution.mts`, `protocol.mts` |
| 5 | Freeze parameters and dataset | `baseline.json`: all production constants (`SETUP_RULES`, `RANGE_RULES`, timeframe maps, bars loaded, spread cap, alert window), SHA-256 of 14 production source files and the golden snapshot, SHA-256 of every raw history file and the fetch manifest, SHA-256 of the Phase 01 artifacts. Write-once | `research/src/freeze.mts`, `reports/baseline.json` |
| 6 | 15% out-of-sample reserve | One calendar cut for all charts: **2024-05-12 00:00 UTC** (a Sunday), sealed share 15.04% of the 1H eligible period (2009-11-18 to 2026-12-04). Written before any outcome existed (`outcomesInspectedBeforeSeal: false`); write-once | `research/src/seal.mts`, `reports/oos-seal.json` |
| 7 | Regression tests | `tests/research-integrity.test.mts`, 27 tests (section 4) | |
| 8 | Research cannot publish, alert or trade | Extended isolation checks (section 5) | `tests/research-integrity.test.mts`, `research-isolation.test.mts` |

Why one cut, not one per chart: a per-chart cut would let a chart's development period overlap another chart's sealed period, so the same price move would be seen in development and in the reserve.

## 2. What the ledgers show (counts only)

| Engine / chart | setups | first-observed | closure-delayed | retrospective | development | sealed |
|---|---|---|---|---|---|---|
| Strict Trend 1H | 311 | 273 | 17 | 21 | 253 | 58 |
| Strict Trend 30m | 210 | 197 | 3 | 10 | 125 | 85 |
| Strict Trend 15m | 250 | 227 | 3 | 20 | 79 | 171 |
| Strict Trend 5m | 144 | 134 | 2 | 8 | 0 | 144 |
| Strict Trend 1m | 85 | 81 | 0 | 4 | 0 | 85 |
| Range 1H | 278 | 185 | 7 | 86 | 235 | 43 |
| Range 30m | 296 | 172 | 3 | 121 | 207 | 89 |
| Range 15m | 235 | 148 | 3 | 84 | 55 | 180 |
| Range 5m | 332 | 221 | 2 | 109 | 0 | 332 |
| Range 1m | 271 | 188 | 1 | 82 | 0 | 271 |

* The totals equal the Phase 01 `sample-sizes.json` counts for all ten pairs: the replay is reproducible.
* Retrospective setups are 5-8% of Strict Trend and 30-41% of Range. They are excluded from the primary sample, so **the Range sample shrinks by about a third**.
* The development sample is small: Strict Trend 1H 253 and 30m 125 are the only cells above 100. 5m and 1m lie **entirely inside the sealed period** and have no development data.
* Overlap between charts is not corrected here: counts must not be added across charts, and the five charts are not independent samples.

## 3. UTC and DST validation

* Weekly-open test (first H1 bar after a gap of 30 h or more must open at 22:00 UTC while the US is on DST, 23:00 UTC otherwise): **869 of 872 match** (99.7%). By regime: US-standard/EU-standard 297/297, US-DST/EU-DST 516/516, US-DST/EU-standard **56/59**.
* The three misses are all in the one regime where the US and EU calendars disagree: **2012-03-12, 2012-03-19, 2026-03-09**.
* **2026-03-09 (explained).** Monday and Tuesday kept the winter session schedule (daily break bar 00:00 server time); from Wednesday 03-11 the break moved to 23:00. The broker's session schedule followed the US DST change (03-08) two days late; the clock itself did not jump. A UTC-anchored volume step on M5 bars sits at 07:20-07:30 server time in the weeks of 03-02, 03-09, 03-16 and 03-23 and moves to 08:25-08:30 in the week of 03-30, exactly the one-hour move the model gives at the EU switch (03-29). So the model's +2 h for that week is supported. (Test: the step must move between weeks exactly as the model's offset moves, all 9 weeks.)
* **2012-03-12 and 2012-03-19 (not resolved).** The daily reopen was 02:00 server time in the winter week before and in both exception weeks, while the daily close moved one hour earlier (22:00). That is a session-schedule irregularity of the same kind, but the data in 2012 has only hourly bars, so no UTC-anchored check is possible. The clock offset is **not proven wrong, not proven right** for those two weeks. Effect if wrong: one hour on two weeks of 17 years (0.2% of weeks).
* The conversion is unchanged (`research/src/time.mts`). It is not the production bridge's behaviour, which applies one current offset to all bars (Phase 01 finding B1, still open).

## 4. Test results

* `npm run typecheck`: clean.
* `npm test`: **104 tests, 104 pass, 0 fail** (Phase 01: 77; Phase 02 adds 27; the strict-engine golden snapshot passes unchanged).
* New tests pin: long and short bid/ask accounting by hand (including a short stopped out by a bid high 0.1 below its stop), stop-wins-tie, slippage, next-open gap, censoring at the cut; ledger classification, per-record consistency (never seen before its trigger closed, pinned spread, segment), deterministic replay (same bytes and hash), chain tamper detection (edit, delete, reorder), refusal to rewrite; seal (Sunday 00:00 UTC, at least 15%, development data closes before the cut, committed seal written before outcomes, matches the dataset); frozen baseline (production sources, golden snapshot, protocol, dataset and Phase 01 artifacts byte-identical); all ten committed ledgers verify and match the index and the seal; DST transitions and the 869/872 result with the three named exceptions; the UTC anchor; gaps never filled; reports labelled as simulations and free of outcome statistics.
* Tests that need the git-ignored raw history skip themselves on a machine without it; the committed reports and ledgers are always checked.

## 5. Isolation (requirement 8)

Beyond the Phase 01 checks (nothing shipped imports `research/`; research imports only four pure signal modules plus `node:fs/url/path/crypto`; no network or process; writes only under `research/reports`; fetch tool read-only): no research source or tool names a messaging, push, database, order, public-track-record or Premium path; Python tools use no network or subprocess library; no shipped file reads `research/reports`, `research/data` or `research/src`. The ledger is a separate file set and never touches `setup_signals`.

## 6. Remaining limitations

1. **The seal is procedural, not cryptographic.** The raw history is on disk; `developmentSeries()` only returns bars that closed before the cut. The protection is the frozen cut, the hashes, the `outcomesInspectedBeforeSeal` record and the tests. Phase 01 computed method-comparison diagnostics (engine versus strict accounting, no win rate or expectancy) on setups that lie in what is now the sealed period; this is disclosed, and no performance figure came from it.
2. **Data:** a demo feed; the spread field is not a cost series; bars are bid; M1 covers 3.5 months, M5 1.4 years; **5m and 1m have no development data at all** and can only be used once, at the end.
3. **No verified historical economic calendar.** The engine's news gate knows 2026-2027 only (developer-compiled, unverified); every earlier replay ran without it. Each ledger header says so.
4. **2012-03-12 and 2012-03-19 unresolved** (section 3).
5. **Costs are assumptions:** the grid (spread 0.15 / 0.30 / 0.50 / 1.00, slippage 0 / 0.10 / 0.25, trigger-close and next-open fills) is developer-defined and uncalibrated against any real broker.
6. **Overlapping charts** are not de-duplicated; no independence correction exists yet.
7. **Production findings B1-B5, B7, B8, B13 remain open** (not research issues; production was out of scope). In particular the live product still shows retrospective setups and spread-repainted levels.
8. Detector thresholds are literals in `detectors.ts`, frozen by hash, not individually listed.
9. The ledger prices with $0.30; levels at other spreads need a re-scan, because the engine's 15%-of-risk rule depends on the spread.

## 7. Readiness for historical backtesting

**Ready to start, under these conditions:**

* Run outcomes only on `segment: development` first-observed records, with `developmentSeries()` and `cutSec` so nothing resolves with sealed bars; report the cost grid, never a single cost.
* The sealed period is opened once, for a frozen design, and the opening is recorded in the report.
* Treat Strict Trend 1H (253) and 30m (125) as the only meaningful development samples; report confidence intervals; do not rank patterns on cells under about 30 setups.
* Do not use `setup_signals` or the public track record as data.

**Not ready for:** any claim on 5m or 1m, any claim of live profitability, or any pooling of charts as independent samples.

## 8. Closeout: final limitations and readiness

Written after the Phase 02 closeout review. No code, cutoff, parameter or ledger was changed for it; only this document and the README.

### 8.1 The common cutoff leaves 1m and 5m without development data

The frozen cut is **2024-05-12 00:00 UTC**. The raw M1 history covers about 3.5 months and M5 about 1.4 years, and both start **after** the cut. The ledgers show it: Strict Trend 5m 0 development / 144 sealed, 1m 0 / 85; Range 5m 0 / 332, 1m 0 / 271. Consequences:

* There is no development sample on which to look at, or tune, anything on 1m or 5m. The cut was **not** moved to fix this: moving it after the seal exists would be the silent change the protocol forbids, and a per-chart cut would let the same price move sit in one chart's development period and another chart's sealed period (section 1).
* 1m and 5m can be evaluated at most once, on sealed data, for a design frozen beforehand on 15m, 30m and 1H. No design decision for 1m or 5m can be informed by data. Any claim on them is out of scope until a longer M1/M5 history exists (this demo feed does not provide one) or a new, separately documented protocol version is opened.
* 15m is thin too: Strict Trend 15m 79 and Range 15m 55 development setups, below the 100 mark.

### 8.2 What has been inspected and what is untouched

| Data | Status |
|---|---|
| **Development period** (bars that closed before 2024-05-12) | Inspected in Phase 01 and 02: counts per class, data-quality audits, setup timing. **No outcome (win, loss, R, profit) has been computed on it either.** It is not "untouched", but it is the period meant for design work. |
| **Sealed period** (2024-05-12 to 2026-12-04, 15.04% of the 1H eligible span) | **Prices were seen.** Phase 01 ran engine-versus-strict-accounting diagnostics on setups in it, and the weekly-open and M5 volume checks used its bars. Setup counts per class are in the ledger. **No win rate, expectancy or profit was computed** from it (the committed reports contain none; a test checks this). |
| **Outcomes of sealed setups under the Phase 02 protocol** (`simulate`) | **Never computed.** This is the only genuinely untouched evaluation item. |

So the reserve is **not a clean out-of-sample set in the strict sense**: its price path has been looked at, and its setup list (levels, counts) is in the ledger. What is still unseen is the result of the frozen execution protocol on it. It also pre-dates this protocol: earlier project history (git, e.g. the multi-regime optimisation commits) tuned and viewed this symbol's data, and nothing in the repository proves those runs never touched the sealed bars. Any later result on the sealed period must therefore be reported as a **single-use, weakly-protected reserve**, not as proof of an edge. The seal is procedural (section 6, item 1).

### 8.3 The unresolved 2012 timestamp exceptions

The weeks of **2012-03-12 and 2012-03-19** are unresolved (section 3): the weekly open is one hour off the model, the daily break pattern looks like a broker session-schedule irregularity, and only hourly bars exist in 2012, so no UTC-anchored check is possible. The clock offset for those two weeks is neither proven right nor wrong.

Implications for historical research:

* Only 1H (and the 4H aggregated from it) reaches 2012; 30m, 15m, 5m and 1m start later, so for them this is moot.
* Possible effect: a one-hour shift of bars in two weeks of 17 years (about 0.2% of weeks). A setup there may have a trigger time, session or news-window flag that is one hour wrong, and its entry may be dated one bar early or late.
* Do **not** edit or delete the weeks silently. If a run is sensitive to them, report it with and without those two weeks (a sensitivity run), and keep them in the default sample so the 869/872 figure stays honest.
* 2026-03-09 is explained (session schedule lagged the US DST change by two days; the clock did not jump); the model is unchanged.

### 8.4 Verification run for the closeout

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm test` | **104 tests, 104 pass, 0 fail** |
| Ledger integrity | all 10 hash chains verify; edit, delete and reorder are detected; file hashes match `ledger-index.json`; every record's segment and observation class re-derive from the cut and the lags; no record holds an outcome |
| Frozen baseline | `freeze.mts` re-run: `oos-seal.json unchanged`, `baseline.json unchanged`; production source hashes (14 files), golden snapshot, protocol, dataset and Phase 01 artifacts match |
| Production untouched | `git diff` of `lib/`, `app/`, `components/`, `tests/fixtures/` is empty; the golden snapshot passes |
| Isolation | no research file names a messaging, push, database, order, public-track-record or Premium path; Python tools have no network or subprocess library; no shipped file reads `research/` |
| Reproducibility | `build-ledger.mts` re-run on the same raw data; see the result line below |
| Simulation labelling | every ledger header and every report `_meta` carries "OFFLINE RESEARCH SIMULATION … not verified real-world trading performance, not a live signal, not the public track record" and the data provenance (MetaQuotes-Demo, bid bars); tests check all ten ledgers and all four reports |

**Reproducibility result:** `build-ledger.mts` was re-run on the same raw history. All ten ledgers came out `unchanged` (311/210/250/144/85 Strict Trend, 278/296/235/332/271 Range), and the SHA-256 of every file in `research/reports/` (four reports and ten ledgers) is identical before and after the run.

### 8.5 Final readiness assessment

**Ready for development-period backtesting of Strict Trend and Range on 1H and 30m**, under the conditions in section 7 (development segment only, first-observed class only, cost grid, no pattern ranking on cells under 30, confidence intervals reported).

**Conditionally usable, with a warning:** 15m (thin development sample, mostly sealed).

**Not ready:** any 1m or 5m claim; any statement of live profitability; pooling charts as independent samples; any use of the sealed period before a design is frozen; anything that treats the sealed period as a clean out-of-sample test (section 8.2).

All data and results in this repository are **simulated research on a demo-feed history**. They are not verified live trading performance and must not be shown as a track record.

## 9. Files

New: `research/src/{meta,protocol,execution,dataset,seal,ledger,freeze,build-ledger,tz-validation}.mts`; `research/reports/{baseline,oos-seal,timezone-validation,ledger-index}.json`; `research/reports/ledger/*.jsonl` (10); `tests/research-integrity.test.mts`; this report.
Modified: `tests/research-isolation.test.mts` (allows `node:crypto`). Unchanged: every production file, the golden snapshot, `mt5_bridge/*`.

Reproduce: `python -I research/tools/fetch_mt5_history.py`, then `freeze.mts`, `tz-validation.mts`, `build-ledger.mts` (about 25 min), then `npm test`. A later fetch gives different bars and a different dataset hash; `freeze.mts` and `build-ledger.mts` then refuse to replace the frozen records.

# Deep Research Engine: architecture (design only)

Status: design written 2026-12-08; Phase P1 approved by the user the same day and implemented (results in section 9). No backtest was run and no sealed/exposed reserve value was analysed. Every output of this engine is DESCRIPTIVE. Any predictive use is a new hypothesis and needs its own predeclared task with explicit backtest authorization.

## 1. What it is, and what it is not

A separate offline engine under a new folder (proposed `research/deep/`) that assembles, per instant, what the existing data can and cannot say about gold in eight areas, with sources, clocks and gaps stated. It is not the live engine (`lib/signal/live/`), emits no signal, level, direction or score, and nothing in `app/`, `lib/signal/` or `components/` imports it. It reuses research modules by import and never edits them, nor the hash-pinned SOURCE_FILES (`research/src/dataset.mts`), nor `mt5_bridge/`.

## 2. Correction to the previous data report

An earlier answer in this session listed M1 volume and the tick windows as usable. They are not for research:
- XAUUSD `M1` (from 2026-08-20) and `M5` (from 2025-06) have **0 bars before the cut**. Every `ticks_sample_*` window is 2025-12 or later. All of it is exposed reserve.
- Therefore there is **no tick-level or M1/M5 data in the development period**. Intraday evidence starts at M15 (2022-08-31) and M30 (2018-06-05).

## 3. Knowledge sources (the nine books)

The book knowledge base is the Obsidian vault at `C:\dev\Trading Knowledge` (138 files: nine book records and notes, concept notes, a Research Library, the PDFs in `Books/`). An earlier version of this document said no per-book notes existed; that was wrong, because only `Documents/Obsidian Vault` and the repo root had been searched. The vault is treated as READ-ONLY. Its own `AGENTS.md` (written for agents working inside it) is followed only for its retrieval rules: read selectively, and what `Index/INDEX.md` lists as unread stays uncovered. Nothing was written to the vault, and no PDF was opened.

Actual reading coverage, from the vault's `Index/INDEX.md` (all records are `draft`):

| Book | Coverage recorded in the vault | Role in the engine |
|---|---|---|
| Murphy | ch. 1-10, 15, 17, 19 in full; ch. 13 partial; ch. 11, 12, 14, 16, 18 and appendices not read | Technical structure, volume/open interest, intermarket (ch. 17) |
| Aronson | intro, ch. 1-6, 9 in full; ch. 7 partial; ch. 8 pp. 389-393 only; file truncated at p. 473 | Evidence standard, data-mining bias, look-ahead |
| Harris | partial 114-page 2002 draft: ch. 1 complete, only 2-3 pages of ch. 2-29 | Spread, costs, microstructure concepts |
| Donnelly | complete ebook; some chapters in full, others partial (list in the vault index) | Regime, correlation instability, liquidity by time of day |
| Lien | complete ebook; partial (list in the vault index) | FX sessions, gold-dollar framing |
| Davey | selected pages of the methodological chapters | Simulation integrity, validation |
| Hyndman/Athanasopoulos | complete PDF; partial | Baselines, forecast evaluation |
| Shiller, Douglas | Shiller ch. 1 and part of ch. 5; Douglas ch. 1-11 | Sentiment and behaviour: qualitative only, no data |

Concept and research notes read for this design (all other notes exist but were not read in this task): `Volume and Open Interest`, `Bid-Ask Spread`, `Market Sessions and Trading Hours`, `Intermarket Analysis`, `Historical Simulation Integrity`, `Gold Macroeconomic Associations`, `Barsky et al - What Drives Gold Prices`, and the Research Library notes on CFTC CMX gold, ALFRED CPI/payroll and ALFRED DTWEXBGS. What they imply for the modules:
- Volume: Murphy's volume and open-interest rules are opinions with no frequencies or samples; Aronson's volume result is a stock cross-section, not a chart rule. Futures volume was reported a day late. So the Volume module only describes tick activity and never states a "confirmation".
- Microstructure: Harris treats the spread as partly information-driven but gives no data in the pages read, so spread is reported as a level and as "not recorded" coverage.
- Sessions: Lien's New York-time sessions are dated opinions; the module reports the UTC hour and does not interpret it.
- Intermarket: Murphy's dollar-commodity-bond chain is an opinion; Aronson found none of 6,402 rules significant after data-mining correction; Donnelly says correlations are unstable. The module reports windowed co-movement with its window and sample size and flags instability, never a standing relation.
- Fundamental/Intermarket candidates from the gold notes (Barsky et al. 2021): real yield (TIPS), break-even inflation, a survey-based inflation expectation and consumer pessimism. The study's daily regression explains about 1.2% of daily variation and is an association, not a signal.
- Sentiment (CFTC): release dates must be verified; "Tuesday plus three days" fails (March 2019 correction and shutdown); the annual files may contain later corrections; futures positioning is not OTC sentiment.

## 4. Global guards (apply to every module)

- **G1 Cut.** One calendar cut: 2024-05-12 00:00 UTC (`research/reports/oos-seal.json`, Sunday, market closed, so DST cannot move it). Every source, not just candles, is cut. Candles only through `seal.developmentSeries`; other sources by `availableAt <= asOf <= cut`.
- **G2 Time.** Per-source clock rules in section 7. Join on availability instants, never on date labels.
- **G3 Missing is explicit.** A module returns `{status:"missing", reason}`; nothing is filled, interpolated or relabelled (tick volume is never called volume or order flow).
- **G4 Descriptive only.** No lean, score or signal; conflicting observations are listed, not netted (as in `market-context.mts`).
- **G5 Read-only and isolated.** Reads data folders only; no network, no production imports beyond what `research/src` already calls; a research-isolation test like `tests/research-isolation.test.mts`.
- **G6 No look-ahead via revisions.** Only first-release (ALFRED initial) macro files. `research/data/fred/DFII10.csv` is the current vintage and runs to 2026-12-03, so it is excluded.

## 5. Layers

```
L0 Source registry   one manifest: file, sha256, development range, clock, availableAt rule
L1 Loaders           read-only; convert the clock per source; keep tick_volume/spread columns that feed.loadSeries drops
L2 Gate              cut + availableAt filter; a test asserts every loaded timestamp < cut
L3 Eight analyzers   section 6, each returns data or {status:"missing"}
L4 Evidence assembler  wrapper over market-context (its CATEGORIES array has 4 entries and is not edited);
                       adds volume, microstructure, regime, quantitative; assessEvidence reports fresh/stale/missing/future/conflicting
L5 Report writer     meta.writeReport under a new reports folder, SIMULATION_NOTICE, source hashes, list of missing items
```

Reuse chain (import only): `feed` -> `seal.developmentSeries` -> `replay` -> `market-stats` / `context-replay` -> `market-context` -> `educational-reasoning.assessEvidence` -> `stats` (bootstrap, Wilson) / `coverage` / `sample-sizes`; `execution2` and `protocol2` only if a backtest is authorized.

## 6. The eight modules

Development counts are bars before the cut.

| Module | Inputs (development range, clock) | Reused | Missing | Output contract | Guard |
|---|---|---|---|---|---|
| Technical | XAUUSD OHLC (bid): H1 84,979 from 2009-11; H4 30,471 and D1 5,114 from 2004-06; W1 1,040; M30 69,985 from 2018-06; M15 40,001 from 2022-08. Broker clock -> UTC per bar | `feed`, `replay`, `market-stats` (the isolation test allows research code to import only `lib/candles.ts`, `lib/types.ts`, `setups/engine.ts`, `setups/range-engine.ts`; live indicator modules are NOT importable without widening that allowlist, which needs approval) | M1, M5, all tick data | Completed-bar statistics and indicator values at an as-of time, per timeframe | Closed bars only; gaps break chains |
| Fundamental | ALFRED initial releases: DFII10 real yield from 2009-01-02; CPIAUCSL and PAYEMS (to 2024-03); one FOMC statement (2019-12) | `fred-import`, `market-context`, `assessEvidence` | Consensus/surprise values, full FOMC sequence, inflation expectations, event times | Dated observations with source, vintage and `availableAt`; the rest "missing" | A record whose time cannot be verified is never given to the context (fred-import rule) |
| Intermarket | DTWEXBGS broad USD (2019-02-04 to 2024-05-03, initial release); XAGUSD H1 from 2010-01 (84,089 development bars), D1 3,698, admitted by the P1 weekly-open test. EURUSD, GBPUSD, USDJPY failed that test and are excluded for time reasons (section 9) | `fred-import`; a new loader beside `feed` using `serverToUtc` | SPX, VIX, oil, US2Y, breakevens, ETF flows, DXY intraday | Aligned co-movement facts (same-window returns and correlations) with window and sample size | **Mandatory first step:** weekly-open timezone test on each FX/silver file (section 7); not used until it passes |
| Volume | `tick_volume` M15 (2022-08) to W1, H1 from 2009-11. `real_volume` only D1 2012-2018, provenance unverified | New loader (feed drops the column); `market-stats` pattern | Exchange volume, profile, order-flow volume | Tick-volume relative to a trailing window, labelled "broker tick count (demo server)" | Never called traded volume; `real_volume` excluded |
| Microstructure | Per-bar `spread` field only. Non-zero share H1: 2010 15%, 2011 89%, 2012-2020 93-100%, 2021 82%, 2022 74%, 2023 96%; D1 2022 44%, 2023 54% | `feed.spreadUsd` (0 = not recorded), Harris on costs; `execution2` cost model only if authorized | Tick history, depth, slippage, fills (the only tick windows are reserve) | Spread level and "not recorded" coverage per window | 0 is treated as missing; `meta.mts` states spread is not a cost series |
| Sentiment | CFTC COMEX gold: 5 weekly reports with verified release dates, 2019-12 (the 2019 annual archive holds 52 rows; only these 5 are verified) | `cftc-import` | Everything outside 2019-12; retail positioning; news sentiment | Positioning share of open interest for dated reports; otherwise "missing" | No release date inferred from a report date; futures positioning is not OTC sentiment |
| Market regime | Derived only from Technical, Volatility, Spread and the clock | `market-stats` volatility; regime thresholds restated from `docs/STRATEGY_RULES.md` as constants (ADX < 20 chop, spread), not imported | News regime (no calendar history) | Descriptive labels: trend/chop, volatility percentile, session in UTC, spread regime; news = "unknown", never "calm" | Thresholds are the existing ones, not tuned |
| Quantitative | Outputs of the modules above | `stats`, `coverage`, `sample-sizes`, ledger/multiplicity record | n/a | Effective sample size, intervals, number of looks already made on 2010-2024, look-ahead flags | No backtest without explicit authorization; the 2010-2024 history has already been used for three families |

## 7. UTC / DST rules

- **XAUUSD raw bars** carry the broker server clock (UTC+2 winter, UTC+3 summer). `feed.loadSeries` already converts per bar with `time.mts` `serverOffsetHours`: US DST dates through 2020-03, EU dates from 2020-10 (switch at 2020-07-01). Validated on weekly opens: 869 of 872 (`timezone-validation.json`). Three weeks stay unexplained (2012-03-12, 2012-03-19, 2026-03-09): the engine marks those weeks "time uncertain, up to 1 h".
- **EURUSD, GBPUSD, USDJPY, XAGUSD files** say "broker server clock" but the calendar model was validated on XAUUSD only. They stay unvalidated (not admitted) until the weekly-open test below passes. It reads timestamps only, never prices or outcomes, and is not a backtest.

**Pass rule for the four symbols, declared 2026-12-08 BEFORE the first run** (implemented as constants in `research/deep/tz.mts`; the run happens once, on H1 development weekly opens only, and the rule is not changed after seeing the result):
- A weekly open is the first H1 bar after a gap of at least 30 hours, converted with `serverToUtc`, that falls on a UTC Sunday (others are counted separately). Do NOT assume XAUUSD's 22:00/23:00 UTC: FX and metals may reopen at different hours.
- Report, per symbol and per calendar regime (US/EU DST states), the distribution of observed UTC open times.
- Let the modal UTC open time in US-DST weeks be `hDst` and in US-standard weeks `hStd`. PASS needs all of: (1) `hStd - hDst` is exactly 60 minutes, i.e. one fixed New York local open time; (2) at least 95% of US-DST weeks equal `hDst` and at least 95% of US-standard weeks equal `hStd`; (3) in the US-DST/EU-standard regime, the only one that separates the US calendar from the EU calendar, at least 90% of weeks equal `hDst`, reported with its own count. If that regime has fewer than 20 weeks the result is INCONCLUSIVE and the symbol is not admitted.
- PASS means the broker-clock model is admitted for that symbol. FAIL or INCONCLUSIVE means the symbol is excluded from the engine for time reasons; the model is not tuned to fit.
- Validity check of the test itself: on XAUUSD H1 development only, it must reproduce the two frozen development exceptions (weeks of 2012-03-12 and 2012-03-19).
- **Day bars.** A D1 bar closes at server midnight, which is 21:00 or 22:00 UTC. Joining a D1 bar to a date-stamped macro value is done on the instants (bar close vs `availableAt`), not on the date label.
- **FRED/ALFRED** values carry dates without times (vintage `realtime_start_date`). The engine does not invent an hour; the importer's rule applies.
- **CFTC** values are as of the report date and public later; only verified release dates are used.
- **Live bridge** subtracts one current offset from all bars (`mt5_bridge/main.py`), so live history can be 1 h wrong across a DST switch. This engine never consumes live bridge candles.

## 8. Phases and approvals

| Phase | Content | Needs |
|---|---|---|
| P1 | Source registry, loaders, gate, the isolation and "no timestamp at or after the cut" tests, and the weekly-open test on the four extra symbols | Approval to build (no backtest, no reserve read) |
| P2 | Technical, Regime, Volume, Microstructure analyzers on development data | P1 |
| P3 | Fundamental, Intermarket, Sentiment wiring through the existing importers | P1; P2 optional |
| P4 | Evidence assembler, Quantitative module, report writer, tests | P2, P3 |
| Later | Any hypothesis (for example volume spike, USD co-movement) | Its own predeclared protocol and explicit backtest authorization |

Open decision for the user: whether to source more data (for example CFTC reports for 2010-2024, more ALFRED series, SPX/VIX/oil/US2Y). Without it, Order flow, Sentiment (outside 2019-12) and News regime stay "missing" by design. Nothing is downloaded without an explicit request.

## 9. Phase P1 results (implemented and run 2026-12-08)

Code: `research/deep/{gate,loader,registry,tz,run-p1}.mts`; tests `tests/deep-gate-registry.test.mts`, `tests/deep-tz.test.mts`; reports `research/reports/deep-source-registry.json`, `research/reports/deep-timezone-validation-fx.json`. Reused by import: `feed`-compatible per-bar clock conversion (`time.mts`), `seal.developmentSeries` as the only bar gate, `fred-import` parsers and `coverage`, `cftc-import`, `dataset.hashRawData`, `meta.writeReport`. Not edited: any `research/src` module, any pinned source, `mt5_bridge/`. The cut is read from `oos-seal.json` and cross-checked against `computeSeal` in a test.

- **Gate and loader.** Every loader returns development bars only (bars that closed at or before 2024-05-12 00:00 UTC), with tick_volume and spread kept and `real_volume` never read. Reserve rows are counted (`droppedAfterCut`), not inspected. Test: the deep loader equals `feed.loadSeries` + `developmentSeries` on XAUUSD H1 and D1.
- **Registry.** 38 sources: 14 admitted, 24 excluded, 0 pending. Admitted: XAUUSD M15/M30/H1/H4/D1/W1, XAGUSD H1/H4/D1, four ALFRED first-release files (DFII10, DTWEXBGS, CPIAUCSL, PAYEMS), and the five-report CFTC extract. Excluded with reasons: XAUUSD M1 and M5 (first bar 2026-08-20 and 2025-06, after the cut), seven tick windows (all 2025-12 or later), the `real_volume` column, current-vintage `DFII10.csv` (669 rows on or after the cut date), the 2019 CFTC annual file, `evaluation/forward/data`, the legacy `.backtest-data`, and EURUSD/GBPUSD/USDJPY. XAUUSD raw hashes still match the pins in `oos-seal.json`. No macro or CFTC record has `availableAt` after the cut.
- **Weekly-open test.** Validity first: on XAUUSD H1 development data it reproduces exactly the two frozen exceptions (weeks of 2012-03-12 and 2012-03-19) and passes (22:00/23:00 UTC; the discriminating regime 48 of 50 weeks). Then, under the pass rule declared before the run:
  - XAGUSD **PASS**: 22:00/23:00 UTC, shift 60 min, discriminating regime 47 of 49 weeks (exceptions: the same two 2012 weeks plus 2014-08-25).
  - EURUSD, GBPUSD, USDJPY **FAIL**, identically: open 21:00 UTC in US DST and 22:00 in US standard time (shift exactly 60 min, one fixed 17:00 New York time, 97.1% and 100% within state), but in the US-DST/EU-standard regime only 35 of 48 weeks match (72.9%, needs 90%).
  - The rule was not changed after seeing this.
- **Post-hoc observation (timestamps only, exploratory, NOT used for admission).** All 13 FX mismatches are the weeks from 2020-10-26 on (the EU-calendar era); the 35 matching weeks are all earlier. The FX first bar is stamped Monday 00:00 server time in every regime and era, whereas XAUUSD and XAGUSD are stamped 01:00 server time and move to 00:00 in exactly those 13 weeks. One hypothesis: the FX weekly open is anchored to the server clock, so it cannot validate the clock model after 2020-10 (before it, server and New York time moved together and the two cannot be told apart). Not tested. Another anchor (for example the Friday close) would be a NEW predeclared check; the only independent M5 check lies in the reserve.
- **Consequences.** Intermarket data in the development period now means XAGUSD (H1/H4/D1) and the USD index; the dollar through EUR, GBP and JPY is excluded until a different validation passes. H4 and D1 files of an admitted symbol are admitted on the same weekly-open evidence as XAUUSD's (the model is validated on H1 opens).
- **Verification run:** the two new test files, `research-isolation` and `research-time` pass (38 tests, 1 skipped before the registry report existed); see AI_HANDOFF for the full-suite result.


## 10. Friday-close clock check for EURUSD, GBPUSD, USDJPY (rule declared 2026-12-08 BEFORE the run)

Approved by the user as a new, predeclared check. It reads timestamps only (no price, no outcome, no backtest), on H1 development bars, and is run **once**.

**What is already known before the run (disclosure).** The weekly-open result in section 9 and the post-hoc observation that the FX first bar of the week is stamped Monday 00:00 server time in every regime. No Friday-close timestamp of any symbol has been printed or inspected; the post-hoc script printed opens only.

**Identification caveat (why a Friday close can fail to settle this).** A close is, like an open, a session event. If the broker defines the FX session in server time, the close moves with the server clock, so it cannot tell a right clock model from a wrong one. If the session is anchored to New York (17:00 local), the close is a fixed New York time and a correct model reproduces it. The test below separates the two cases; it does not pretend to resolve the third.

**Definition.** A Friday close is the last H1 bar before a gap of at least 30 hours (gap measured on the server clock, as for opens); its close instant is the bar open plus 1 hour, converted with `serverToUtc`. It counts only if that instant is a UTC Friday (any other case is counted separately: holiday weeks). A close earlier than 19:00 UTC is an "early close" (holiday sessions): counted and listed, not part of the shares. Nothing else is excluded. The regime of a week (US-DST/EU-DST, ...) is that of the close instant.

**Outcome rule (constants in `research/deep/tz-close.mts`, not changed after the run).**
1. *NY-anchored PASS* needs all of: modal close time in US-DST weeks (`cDst`) and in US-standard weeks (`cStd`) differ by exactly 60 minutes; at least 95% of US-DST weeks equal `cDst` and at least 95% of US-standard weeks equal `cStd`; at least 90% of the US-DST/EU-standard weeks equal `cDst`, with at least 20 such weeks (fewer: INCONCLUSIVE, too few weeks).
2. *INCONCLUSIVE (server-anchored)*: rule 1 fails in the US-DST/EU-standard regime, AND in the era from 2020-10 (server on EU dates) at least 95% of the closes have the same server-clock HH:MM across all regimes. The data then says the close follows the server clock, so it cannot validate the clock model. The symbol stays excluded; this is not scored as a model failure.
3. *FAIL*: neither anchor fits (rule 1 fails and the server-clock share in the era is under 95%). Excluded.
4. **Validity gate on XAUUSD first**: the XAUUSD close must pass rule 1 (the XAUUSD clock is already validated by its opens). If it does not, the whole check is INVALID: no FX symbol is admitted and the check is dropped. XAGUSD is reported for information; its admission (by its opens) is not changed, a failed close is recorded as a caveat.
5. *Admission of an FX symbol* requires outcome 1. In that case the failed weekly open is recorded as a caveat on the registry entry ("first bar of the week is server-anchored from 2020-10; do not use its time as a clock witness"). Outcome 2 or 3 leaves the symbol excluded for time reasons.

What a PASS would not show: that the clock model is right on the Sunday opens of those weeks (unresolved), or anything about price behaviour.

### Result of the Friday-close check (run once, 2026-12-08; `research/reports/deep-timezone-friday-close.json`)

- **Validity gate: FAILED, so the check is INVALID** under rule 4. XAUUSD (730 non-early Friday closes, 6 early, 32 not on a UTC Friday): modal close 21:00 UTC in US-DST and 22:00 in US standard time (shift 60 min), but only 84.4% and 82.1% of closes equal the mode (needs 95%), and in the US-DST/EU-standard regime only 12 of 47 weeks (25.5%). The rule was not changed.
- **Consequence:** no FX symbol is admitted by this check. EURUSD, GBPUSD, USDJPY stay excluded for time reasons. For information (same rule, not valid): the three FX symbols and XAGUSD all give the same picture (shift 60; 77-87% within state; discriminating regime 21-31%; since 2020-10 91.7-91.9% of closes sit at server 23:00, which is below the 95% server-anchored line).
- **Post-hoc exploratory tally (not a test; `research/reports/deep-xau-friday-close-by-year.json`).** The XAUUSD mismatch is concentrated in the US-DST/EU-standard weeks before 2021 (3-4 Fridays a year): the close sits at 20:00 UTC there instead of 21:00, and in 2021 and after those weeks close at 21:00 as the New York anchor predicts. 2010 differs more (a 20:00 close on most DST Fridays). The weekly opens of the same weeks pass (48 of 50 at the expected time), so Friday closes and Sunday opens disagree about the clock in those weeks. Unresolved: which one reflects the server clock, or whether the broker's Friday schedule differed then. It is recorded as a **±1 hour clock caveat on every XAUUSD source** for weeks where the US and EU DST calendars disagree (and the three unexplained open weeks). Any hour-of-day feature must treat those weeks as uncertain.
- **What this does not show:** it does not show the clock model is wrong or right; it shows Friday closes are not a stable anchor on this broker, so they cannot arbitrate for FX. The FX clock remains unvalidated; an independent anchor (an exchange-timed event) would need its own predeclared design.

## 11. P2 and P3 implemented (2026-12-08, descriptive; no backtest, no reserve read, no hypothesis)

Code in `research/deep/`: `types`, `indicators`, `context` (shared precomputation and the as-of rule), `technical`, `regime`, `volume`, `microstructure` (P2); `evidence`, `fundamental`, `intermarket`, `sentiment` (P3); runners `run-p2.mts`, `run-p3.mts`, `run-registry.mts`. Tests: `tests/deep-indicators.test.mts`, `tests/deep-analyzers.test.mts`, `tests/deep-p3.test.mts`, `tests/deep-tz-close.test.mts`. Reports: `deep-p2-descriptive-census.json`, `deep-p3-descriptive-census.json`, `deep-source-registry.json`.

**Contract.** Every module returns `ModuleResult`: as-of time, status, facts, a `missing` list in words, caveats and the `conventions` it restates (vault note, book position, the vault's tag, what evidence the source gives, how this engine uses it). No module returns a forecast, score, signal or forward return. A static test forbids indexing ahead of the as-of bar and the words forward/outcome/profit/backtest in analyzer code.

**As-of invariance (tested).** A snapshot at bar i computed from a series cut after bar i equals the snapshot from the full series, for Technical, Regime, Volume, Microstructure and Intermarket, on synthetic series and on real XAUUSD H1 and XAUUSD/XAGUSD D1 data. Indicators are checked for parity against `lib/signal/indicators.ts` and `lib/signal/setups/ta.ts` (a test may import them; research code may not) and for causality by truncation.

**Missing stays missing.** Spread 0 and tick volume 0 are "not recorded" (null, status `missing`), warm-up values are null, news is "unknown" (never calm) so a regime result is never `ok`, and CPI/payroll levels are not turned into inflation rates.

**Evidence gate (`evidence.mts`).** Availability has a type: `verified-release`, `vintage-date-conservative`, `inferred`, `unknown`. `admit()` rejects `inferred` and `unknown`, anything after the as-of time and anything after the cut. A CFTC availability computed from a report date is therefore refused by construction (tested), as the user required; Sentiment remains the five verified December 2019 reports.

**Clock.** Regime marks the weeks where the US and EU DST calendars disagree (before 2021) as "clock uncertain by up to 1 hour" (section 10); sessions are labelled in each centre's own local time with its own DST (Tokyo 09-18, London 08-17, New York 08-17), bars longer than an hour carry no session.

**Fundamental is withheld.** The four ALFRED files pass the cut and availability checks but the FRED terms are not cleared (`docs/research/deep-data-sources-study.md` section 5), so the registry status is `withheld-terms` (one flag, `FRED_TERMS_CLEARED`, in `registry.mts`) and `fundamentalAt` returns `withheld-terms` without reading a value. The code is tested on synthetic records (latest public value, publication lag, blank gaps, refused inferred and after-cut records).

**Intermarket is XAUUSD vs XAGUSD only** (EURUSD/GBPUSD/USDJPY unvalidated, dollar index withheld, SPX/VIX/oil/US2Y absent): trailing log-return correlation over 20/60/250 bars with the pair count and the previous window's value, joined on identical bar times, a hole in either series breaks the pair.

**Descriptive census (counts only; `deep-p2-descriptive-census.json`, `deep-p3-descriptive-census.json`).** XAUUSD development bars: M15 40,001, M30 69,985, H1 84,979, H4 30,471, D1 5,114, W1 1,040. ADX bands on H1: strong (25+) 42,439 bars, developing 16,755, range/weak 25,758, 27 not computable. Tick volume recorded on every bar of every timeframe; spread recorded on 98.6% of M15, 92.9% of M30, 88.4% of H1, 63.5% of H4, 59.7% of D1, 53.5% of W1 bars. The clock caveat covers 4,158 H1 bars. XAUUSD/XAGUSD D1 co-movement at year ends 2010-2024: 250-bar correlation 0.73-0.91 and 20-bar correlation 0.63-0.90, with the previous window's value differing by up to about 0.25 (unstable, as Donnelly and Lien warn); XAGUSD starts in 2010. Sentiment snapshots: missing before 2019-12-06 12:00 UTC, the 24 December report visible at 2019-12-31 19:00 UTC (age 0.29 day), stale after 2020-01-10 12:00 UTC (10 days). These are descriptions; nothing here is a test and nothing relates a label to a later price.

**Look register (multiplicity).** The project has no machine-readable multiplicity ledger; the looks made at the development data by this engine are recorded in each report's `lookRegister` and here: `deep-p2-census-v1` (label counts and coverage), `deep-p3-census-v1` (sentiment snapshots, XAUUSD/XAGUSD correlations at 20 year ends), plus the timestamp-only clock looks (weekly opens, the Friday close, and the post-hoc tallies). None tested a hypothesis. 2010-2024 had already been used for three strategy families.

## 12. Book knowledge used by each module (vault `C:\dev\Trading Knowledge`, read-only; every note there is `draft`)

The vault records what each book SAYS and tags it ("Opinion · descriptive", "Opinion · predictive claim", "Evidence"). The engine uses only definitions and formulas as descriptive facts, never a predictive claim as a prediction, and each result carries the convention with its source.

| Module | Used from the vault | Not used / limits |
|---|---|---|
| Technical | Moving Averages, Oscillators, Trend and Market Structure (Murphy ch. 4, 9, 10: EMA, Bollinger, RSI, stochastic, ROC, MACD, swing HH/LL; Aronson ch. 1, 6: only programmed rules are objective, data-mining bias, effective number of rules) | Murphy ch. 11, 12, 14, 16, 18 unread; extremes, divergence and "trend continues" are predictive claims with no data in the source; lengths (14/20/50) have no evidence |
| Regime | ADX bands (Lien ch. 8, Table 8.2 via `STRATEGY_RULES.md`); Market Sessions and Trading Hours (Lien ch. 1, 5, flagged: the book gives New York times and does not discuss DST; gold sessions absent); Volatility (Harris ch. 20, cut off) | news regime unknown; no volatility measure in the vault, so the percentile is engine-defined |
| Volume | Volume and Open Interest (Murphy ch. 7; Harris ch. 8, 20 cautions) | OBV/volume-confirmation rules are not applied; tick count is not traded volume |
| Microstructure | Bid-Ask Spread, Transaction Costs (Harris ch. 4, 13, 14; partial 114 pp.) | no ticks, depth, fills or realised spread in the development period |
| Fundamental | Gold Macroeconomic Associations (Barsky et al. via the Research Library), Historical Simulation Integrity (publication date is not intraday availability), ALFRED notes | withheld for FRED terms; no consensus or surprise data |
| Intermarket | Intermarket Analysis (Murphy ch. 17; Donnelly ch. 8; Lien ch. 6: instability, window dependence, shared USD leg) | only XAUUSD/XAGUSD; Aronson ch. 9 found no corrected-significant rule built on intermarket inputs |
| Sentiment | Sentiment and Contrary Opinion, CFTC CMX Gold note (Donnelly ch. 9: sentiment is not positioning) | contrary-opinion claims are opinions; five reports only |
| Quantitative (P4, not built) | Hypothesis Testing, Sample Size, Data-Mining Bias, Walk-Forward Validation, Davey/Hyndman notes | needs its own approval |

## 13. VPS: what it could be used for (a plan only; nothing set up, no network code, no deployment)

Facts to settle with the user first: operating system, provider and region, specs, whether an MT5 terminal is or can be installed there (the Python MT5 package used for exports is Windows-only), who else has access.

1. **Terms limit what may be stored there.** FRED/ALFRED content may not be stored, cached or archived (clause (p)), so no ALFRED file goes to the VPS until the terms question is resolved. Broker (MetaQuotes demo) history has no verified terms in this project: keep it where it already is unless the user checks them. CFTC is public domain (acknowledgement requested), so CFTC data may be stored.
2. **Sealed reserve in separate custody.** The strongest protection for the exposed reserve (bars after 2024-05-12 and the forward data) is physical separation: keep the development files on the analysis machine and the reserve files only on the VPS in a directory the analysis user cannot read, with the SHA-256 pins already in `oos-seal.json` as the integrity check. Today the separation is only a discipline.
3. **A verified availability archive, going forward.** CFTC and primary macro sources publish no historical release timestamps (study doc). A small collector run on the VPS on release days that records the fetch time of each public release would create verified availability for NEW data from now on, which the historical record can never provide. It must live outside `research/` (research code has no network capability by test), store only public-domain sources (CFTC; Federal Reserve Board H.15/H.10 and BLS pages if their terms allow, to be read first), and identify itself honestly. This is the one use that fixes a real gap.
4. **Compute.** Current jobs are small (the P2 census runs in seconds, the longest existing replay in about 15 s), so compute alone does not need a VPS. Heavy bootstrap or walk-forward work, if later authorized, could run there; outputs still go to `research/reports` and are committed.
5. **Rules that carry over.** System clock UTC; scripts deterministic and offline; every run records the commit hash, Node version and input hashes; no credentials in the repository; SSH keys, not passwords; the live app's MT5 bridge stays separate from research; no research code reads the reserve without an explicit task.

Next decision for the user: whether any of 2-4 is wanted, and the answers to the facts above. No VPS action is taken without an explicit request.

## 14. P4: unified snapshot and report (design frozen 2026-12-08 BEFORE the first run; approved by the user, descriptive only)

Scope: assemble the seven modules of P2 and P3 plus a Quantitative module into one as-of snapshot and one report. No backtest, no hypothesis, no forward return, no outcome statistic, no reserve read. The anchors, conflict rules and census below are fixed here and are not changed after the run.

**Deviation from section 5 (L4).** The assembler is NOT a wrapper over `market-context` / `assessEvidence`: those consume replay-built observations that carry a lean (bullish/bearish/neutral), which guard G4 forbids, and the replay reads ALFRED files directly, which would bypass the `FRED_TERMS_CLEARED` withhold. The assembler composes the deep modules (`research/deep/assemble.mts`) and reuses only the freshness vocabulary (fresh, stale, missing, withheld-terms).

**Snapshot contract.** `assembleAt(inputs, asOf)` returns: `integrity` (as-of at or before the cut; every bar used had closed by the as-of time; reserve not read; no revised vintage used), one section per module (technical, regime, volume, microstructure for each of M15, M30, H1, H4, D1, W1; intermarket XAUUSD/XAGUSD on H1, H4, D1; fundamental; sentiment; quantitative), each with `status`, `facts`, `missing`, `caveats` and the registry source ids with their registry status, a `conflicts` list, and the consolidated `missing`. A source that is not `admitted` in the committed registry makes its section `missing` or `withheld-terms`; it is never read around. Every timeframe appears at every instant: before a series starts the section is `missing` with the reason. No section contains a score, lean, signal or forward return.

**Quantitative module (descriptive).** Per snapshot: bars available per timeframe, and for each intermarket pair and window (20, 60, 250 bars) the pair count, the lag-1 autocorrelation of both return series, an approximate effective sample size `n_eff = n(1 - rx*ry)/(1 + rx*ry)` capped at n, and an approximate 95% Fisher-z interval of the correlation using n_eff. These are approximations (returns are autocorrelated and heavy-tailed; the vault notes Autocorrelation and Confidence Interval say naive intervals are too narrow and a blocked bootstrap is the proper tool, which this engine does not run). Report level: a checklist of the evaluation standards from the vault notes Hypothesis Testing, Data-Mining Bias, Sample Size, Walk-Forward Validation (each with its state: not applicable because no hypothesis is tested; not available because the reserve is exposed; not run), and the count of prior families that already looked at the development data.

**Prior evidence (verdicts and pointers, not numbers).** For each prior family (Phase 03 protocol-v2, live rules, book strategies, the L3B lead and its cross-market check, the forward ledger) the report records the document, the SHA-256 of the cited result file, the gate verdict in words, and verbatim sentences from the repository documents. A test checks that every quoted sentence occurs in its cited file and every hash matches. The report contains no performance figure and the same regex that guards the older reports (win rate, expectancy, profit factor, net profit, Sharpe, drawdown, mean R) is applied to it.

**Conflicts (listed, never netted).** Two kinds. (a) Data conflicts, by fixed rules per snapshot: R1 the ADX bands of the computed timeframes include both `strong` and `range-or-weak`; R2 the +DI/-DI directions differ across timeframes; R3 the sign of close minus EMA50 differs across timeframes; R4 one timeframe shows higher highs with higher lows while another shows lower highs with lower lows; R5 on an intermarket pair the 20-bar and 250-bar correlations have opposite signs; R6 a session label is given on a timeframe of one hour or less while the clock is uncertain by up to one hour (the DST-calendar weeks before 2021). (b) Knowledge conflicts, a static register with verbatim quotes from the repository documents: intermarket (Murphy vs Aronson vs Donnelly), volume, the ADX bands versus the live-rules finding, indicator lengths without evidence, positioning versus sentiment, Friday close versus Sunday open, book recipes versus the project's own evaluation, the vault's draft status, and the L3B lead (development vs confirmation vs cross-market).

**Anchors (full snapshots), chosen by data features only, never by price events.** 31 December 19:00 UTC of each year 2010-2023 (14); 2024-05-10 21:00 UTC (the last Friday close before the cut); 2012-03-14 12:00 UTC (a week whose open the clock model does not explain); 2019-03-20 12:00 UTC and 2020-10-28 12:00 UTC (weeks where the US and EU DST calendars disagree); 2019-12-14 12:00 UTC (inside the verified CFTC reports). 19 anchors.

**Census (counts only).** For every weekday at 12:00 UTC from the first day with a closed H1 bar through 2024-05-10: the status of each module, the number of snapshots with each conflict rule, and how many snapshots have each section missing, by year. No value is related to a later price.

**Run once.** One run of `run-p4.mts`; the look is recorded in the report as `deep-p4-snapshots-v1` (a descriptive look at the 2009-2024 development data; no hypothesis, no outcome).

**P4 criteria and the test that checks each** (`tests/deep-p4.test.mts`): C1 as-of invariance of the whole snapshot including Quantitative (inputs truncated at the as-of time); C2 every section carries a status and registry source ids that exist with the expected status; C3 determinism (two assemblies and two report builds are deep-equal, input hashes recorded and equal to the files); C4 no date or timestamp anywhere in a snapshot (facts, missing reasons, caveats, the rendering; exempt: the declared cut and registry source ids) is after the as-of time, which is at or before the cut (the engine refuses a later as-of); C5 no outcome words in the report and no forward/outcome/profit/backtest/winRate words in assembler code; C6 the reserve is untouched (only the development gate loads bars, the as-of cap, dropped-row counts only); C7 missing, unknown and withheld are explicit (Fundamental withheld, M15 missing before 2022-08, spread 0 not recorded); C8 each conflict rule fires and does not fire on synthetic modules; C9 prior-evidence quotes and hashes are verified against the repository; C10 report drift (anchors and one census year regenerate to the committed values when the data is present).

### Result of the P4 run (2026-12-08; `research/reports/deep-p4-historical-snapshots.json`, about 1 MB)

Code: `research/deep/{assemble,conflicts,quantitative,prior-evidence,inputs,render,report,run-p4}.mts`; test `tests/deep-p4.test.mts` (40 tests, C1-C10). Anchors, rules and census are exactly as frozen above.

- **Three runs, two defects, both found by tests; no rule was tuned.** (1) The first run was followed by test C1 (as-of invariance of the whole snapshot), which failed: the P3 Sentiment and Fundamental modules report a count of refused records, including "not yet public at the as-of time", so a snapshot revealed that later records exist. The assembler now shows a module only records that were observed and public by the as-of time (`seen()` in `assemble.mts`; the P3 modules are unchanged) and each of those two sections carries a caveat saying so. The report was regenerated with the same anchors, rules and census. As a consequence the assembler never shows the Fundamental "observed but not yet public" count; it is always 0 there. (2) Tightening C4 to scan every string showed that the M15 and M30 "missing" reasons named the start date of the later series ("the series starts 2022-08-31"), and a Fundamental text named December 2019, which tells an early snapshot that later data exists. The reasons now say only "no closed 15m bar at the as-of time" and the date was removed from the Fundamental text; the report was regenerated again (anchors, rules and census counts unchanged; only reason texts and hashes changed). The P3 census report `deep-p3-descriptive-census.json` still holds the older Fundamental text (a historical record at 2019-12-31, not regenerated). Tracked text files are hashed with LF line endings (`normText`) so the pins hold on every checkout; git-ignored data is hashed as raw bytes, like `hashRawData`.
- **What the snapshot holds.** 19 anchors, each with XAUUSD technical, regime, volume and microstructure sections on M15, M30, H1, H4, D1 and W1 (M15 is missing before 2022-08-31, M30 before 2018-06-05, each with the reason), intermarket sections for XAUUSD/XAGUSD on H1, H4 and D1, Fundamental (withheld-terms), Sentiment, Quantitative, the fired conflicts, the consolidated missing list with scopes, and a plain-text rendering. Conventions are stated once per module at report level; every section lists its registry source ids.
- **Census (counts only; 3,790 weekdays at 12:00 UTC, 2009-11-02 to 2024-05-10; 0 integrity failures).** Days on which each conflict rule fired: R1 ADX extremes 2,692; R3 price versus EMA50 2,418; R4 swing structure 2,353; R2 DI direction 1,840; R6 session on an uncertain clock 190; R5 intermarket window sign 7. At least one rule fired on 3,643 of the 3,790 days. Reading: disagreement between timeframes is the normal state of this data, so it is listed and never netted; it is not evidence for or against any rule. Section statuses: Fundamental withheld-terms on all 3,790 days; Sentiment missing on 2,635 and `partial` on 1,155 (that `partial` includes a stale 2019-12 report: the report is not refreshed after 2020-01-10, and the census counts the status only, each anchor shows the age and the stale flag); Quantitative partial on 3,745 and missing on 45 (before the silver series starts); M15 missing on 3,348 days (ok on 442).
- **Quantitative.** Each snapshot gives bars available per timeframe and, for each pair and window (20, 60, 250), the pair count, lag-1 autocorrelations, an approximate n_eff and an approximate 95% Fisher-z interval. Short windows have wide intervals (for example the 20-bar D1 interval at 2019-12-31 runs from 0.57 to 0.92 around 0.81); the 250-bar intervals are narrower. They are approximations and likely too narrow (the vault says a blocked bootstrap is the proper tool; it is not run). The report-level standards list marks hypothesis testing not applicable, an untouched holdout not available, walk-forward and blocked bootstrap not run.
- **Prior evidence (verdicts and pointers).** Five families (Phase 03 protocol v2, live rules, book strategies, the L3B lead with its cross-market check, the forward ledger) and two status facts (reserve exposed; no independent dataset admitted), 30 verbatim quotes in all, each checked against its repository file; result files pinned by SHA-256. Nine knowledge conflicts are listed with quotes, among them the L3B lead (a development result, a failed confirmation, a failed cross-market check) and Friday close versus Sunday open.
- **What P4 does not do.** No hypothesis, no p-value, no forward return, no performance figure, no lean, no score, no signal; FRED stays withheld; FX stay excluded; the dollar index is unused; the reserve is not read. Predictive use of any of this would be a new hypothesis with its own predeclared task and explicit backtest authorization.

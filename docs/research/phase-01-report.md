# Phase 01 report: data integrity, existing-system audit, and preparation for historical validation

Scope: XAUUSD only, Scalping and Day modes, the three book-based setups (flag, false breakout, perfect order) and the range bounce.
Rules followed: no strategy parameter changed, no live signal filter added, no DXY/10Y gate, no new strategy, no optimisation,
no fabricated data or results. Every number below was measured on the real MT5 history fetched on **2026-12-04** or by running
the unchanged production engine on it; the raw outputs are in `research/reports/*.json`.

**What this report is not:** a performance report. Nothing here claims a win rate, expectancy or profit. Phase 01 measures the
data and the code; Phase 02 is where the setups are tested.

Written for: the project team (owner, ChatGPT lead, Gemini reviewer) deciding whether and how to start Phase 02.

---

## Summary in ten lines

1. **The history is a MetaQuotes demo feed**, not a retail broker's: server `MetaQuotes-Demo`, terminal build 6368. Prices are bid-based and structurally clean (no duplicates, no OHLC violations), but spreads are stylised and cannot calibrate trading costs.
2. **Depth is limited to 100,000 bars per intraday timeframe** (M1 3.5 months, M5 1.4 years, M15 4.3 years, M30 8.5 years, H1 17 years; H4/D1/W1 back to 2004).
3. **The server clock is not UTC and not a constant offset.** It is UTC+2/+3 and followed US DST dates until 2020, EU dates from autumn 2020. A model that fits 99.7% of weekly opens was built; a constant +2 fits 36.6%.
4. **The production bridge applies one offset to all bars** (`mt5_bridge/main.py:288-290`): up to 1 hour wrong for bars older than the last clock change (5% of H1 polls have such bars inside the 150-bar scan window).
5. **No look-ahead bias** in either engine: 1,500 live-vs-future comparisons, 0 differences (with a negative control that proves the test can detect peeking).
6. **Repainting exists, in two forms:** (a) a setup can appear ~150 bars after its trigger when an earlier same-pattern setup scrolls out of the scan window (Strict Trend: 0-13% of setups; Range: 25-50%); (b) entry/stop/target move on every poll because the live spread is applied retroactively (66-95% of Strict Trend setups, median 0.5-0.9 USD).
7. **Transaction costs:** long accounting is exact; short accounting is not the mirror of reality (no outcome changed in 173 shorts, but entry is booked one spread worse and stop/target are tracked on the bid). With an explicit grid, spread alone moves the number of setups by -20% to +66%.
8. **Documentation did not match the code** in 7 places (ADX thresholds, gates, Range engine claims, UI text about a removed engine): fixed in text only.
9. **The engine skips the newest closed bar when the market is closed** (weekend, daily break): 13% of H1 Strict Trend setups trigger on the last bar before a closure and surface only after reopening.
10. **Davey's methodology is not yet satisfiable:** out-of-sample data has to be reserved and costs modelled with a grid before Phase 02 runs anything. The sample sizes (section 8) decide how many tests are possible.

---

## 1. Existing implementation audit

### 1.1 What was audited and how

| Component | File | Method |
|---|---|---|
| Strict Trend scan (flag, false breakout, perfect order) | `lib/signal/setups/engine.ts`, `detectors.ts`, `ta.ts` | read in full; run unchanged on real history through `scanTimeframe` |
| Range bounce | `lib/signal/setups/range-engine.ts` | read in full; run unchanged through `scanRangeTimeframe` |
| Direction gate, time gates, pricing | `engine.ts` (`directionAt`, `triggerTimeBlocked`, `priceSetup`) | read; probed by the audits |
| News calendar | `lib/signal/calendar.ts` | read; coverage measured |
| Recorder (track record) | `lib/server/setup-recorder.ts` | read |
| Alert freshness | `lib/alerts.ts` (`isFreshTrigger`), `app/api/cron/setup-alerts/route.ts` | read |
| MT5 bridge candle path | `mt5_bridge/main.py` (offset learning, `/api/candles`) | read |
| Production data shape | `lib/server/mt5.ts` (`MT5_BARS`, `liveSpread`), `lib/server/signal-service.ts` | read |

**Not audited in Phase 01** (stated so nobody assumes they were): pending-setup / entry-zone logic (`pendingSetups`, `rangePendingSetups`), active-setup selection (`active.ts`) and the verdict, the 8-timeframe alignment (`lib/track/alignment.ts`), the dashboard, and everything outside signal generation.

### 1.2 Per-pattern findings

**Flag** (`detectors.ts: flag`). Uses only bars `0..i`; the stop anchor is the flag's low and the target is Murphy's measuring implication (`flagHigh + pole height`). Differences from the book are listed in section 4. The detector re-triggers on consecutive bars while the previous flag setup is not busy.

**False breakout** (`falseBreakout`). Implements Lien's 20-bar high, 2-bar low within 3 bars, retake of the high within 3 bars; stop below the shakeout low; fixed 2R target (one of Lien's two exit options). Uses only bars `0..i`.

**Perfect order** (`perfectOrder`). 10/20/50/100/200 SMA stack, entry 5 bars after it first forms if it still holds, stop at the formation bar's low. Lien exits when the order breaks; the engine substitutes a fixed 2R target (documented in the file header). By construction the trigger fires at exactly `formation + 5`.

**Range bounce** (`range-engine.ts`). Support/resistance from clustered pivots in the previous 60 bars, ADX < 20, rejection close, confidence checklist >= 60. It **does not apply** the news window, the Asian-session block or the 2 ATR stretch limit, and its direction test is looser than Strict Trend's (section 3, B7). It is never alerted (`app/api/cron/setup-alerts/route.ts:96-120`).

### 1.3 The shared pipeline

Entry = trigger close + spread; stop = anchor - (spread + 0.1 ATR); target = book target or fill + 2 x risk + spread; rejected if spread > 15% of risk or reward < 2R; one setup per pattern and side at a time (`busyUntil`); outcome tracked on every later bar (stop wins a tie). Shorts are the same detectors on the mirrored series (`ta.ts: mirror`). The scan window is the last 150 closed bars (`SETUP_RULES.lookbackBars`).

### 1.4 Audit results: look-ahead, repainting, cost accounting

Method: the harness (`research/src/audits.mts`) shapes data exactly like the live feed: the newest `MT5_BARS` bars of each chart, the forming bar rebuilt flat at its open (the only thing a live feed knows), the direction chart sliced at the same instant. It then calls the unchanged engine. Tests of the harness itself are in `tests/research-audits.test.mts`.

#### Look-ahead bias: none found

For 10 engine/timeframe pairs x 150 random instants each, the engine was run on the live-shaped slice and again with the next 200 real bars of both charts appended (forming bar with its true OHLC). Setup ids, sides, patterns and all levels had to be identical (outcomes may differ by design).

| | 1m | 5m | 15m | 30m | 1H |
|---|---|---|---|---|---|
| Strict Trend: instants with any difference | 0 / 150 | 0 / 150 | 0 / 150 | 0 / 150 | 0 / 150 |
| Range: instants with any difference | 0 / 150 | 0 / 150 | 0 / 150 | 0 / 150 | 0 / 150 |

A **negative control** (`tests/research-audits.test.mts`) injects a rule that peeks one bar ahead; the audit flags it. A synthetic-market version of the property also runs in CI (5 seeds x 3 chart pairs x 2 engines).

#### Repainting: present, two mechanisms

Method: poll the engine right after every bar opens over the last 8,000 bars (1m, 5m, 15m) or 12,000 bars (30m, 1H) and record what a user would see. "Late" = first shown more than one poll after the first poll following its trigger; the delay is in bars after the trigger.

**(a) Scan-window state dependence** (constant $0.30 spread, so no spread effect):

| Engine / chart | distinct setups | stable | appeared late | median delay (bars) | late and older than 20 bars |
|---|---|---|---|---|---|
| Strict Trend 1m | 12 | 11 | 1 | 118 | 1 |
| Strict Trend 5m | 19 | 18 | 1 | 149 | 1 |
| Strict Trend 15m | 23 | 20 | 3 | 148 | 3 |
| Strict Trend 30m | 35 | 35 | 0 | n/a | 0 |
| Strict Trend 1H | 45 | 44 | 1 | 147 | 1 |
| Range 1m | 26 | 16 | 10 | 148 | 10 |
| Range 5m | 23 | 17 | 6 | 146 | 6 |
| Range 15m | 46 | 23 | 23 (22 late) | 148 | 22 |
| Range 30m | 40 | 22 | 18 (16 late) | 148 | 16 |
| Range 1H | 32 | 19 | 13 (12 late) | 149 | 12 |

Mechanism: `busyUntil` starts empty at the window start, so a setup that was hidden by an earlier unresolved setup of the same pattern/side becomes visible only when that earlier one scrolls out of the 150-bar window, i.e. up to ~150 bars after its trigger. No setup disappeared early. Consequences: Active trades can list a setup that is 150 bars old as if running; `setup-recorder.ts` writes every trigger it finds in the window, so such setups enter the track record after the fact. **Alerts are protected** by `isFreshTrigger` (20 minutes).

**(b) Spread repainting** (live-spread proxy: each poll prices with the MT5 `spread` of the bar it polls on, falling back to $0.30 like `liveSpread`; this is a proxy for the tick spread, which the demo feed does not provide historically):

| Engine / chart | setups whose levels changed between polls | median / max drift of entry, stop or target (USD) |
|---|---|---|
| Strict Trend 1m | 3 / 12 | 0.72 / 1.02 |
| Strict Trend 5m | 18 / 19 | 0.48 / 14.28 |
| Strict Trend 15m | 20 / 23 | 0.90 / 3.42 |
| Strict Trend 30m | 23 / 35 | 0.78 / 8.16 |
| Strict Trend 1H | 38 / 46 | 0.48 / 1.50 |
| Range 1m-1H | 9-35 of 26-47 | 0.06-0.12 / 0.25-1.36 |

Drift comes from the spread entering entry, stop and (for fixed-2R targets) the target. The existence of a setup also flips when the spread crosses the 15%-of-risk rule (Strict Trend 1m: 1 -> 3 flickering setups). The recorder prices a setup with the spread at the moment of recording, so a recorded row's levels can differ from the levels that were alerted.

#### Transaction-cost accounting

Sample: every distinct setup of the constant-spread replays (long 128, short 173). Strict execution = long exits on the bid; a short sells at the bid and buys back at the ask (bid + spread), so its stop triggers at `bid + spread >= stop` and its target at `bid + spread <= target`.

| | setups | resolved | outcome changed under strict execution | mean R, strict minus engine |
|---|---|---|---|---|
| Long | 128 | 127 | **0** | **0.000** |
| Short | 173 | 173 | **0** | **+0.033 R** (0.014-0.08 by chart) |

Reading: long accounting is exact for bid-based bars. For shorts the engine (1) books the entry at `close - spread` although a short really fills at the bid (a conservative bias of one spread, ~0.03 R), and (2) tracks stop and target on the bid instead of the ask (optimistic by one spread). No outcome flipped in this sample, so (2) did not bite, but the design error is real and pinned by `tests/research-audits.test.mts` (a bid high of 104.9 against a stop of 105.0 is a stop-out for a broker and not for the engine).

#### Fill assumption (close + spread vs next-bar open)

The engine fills at the trigger bar's close. A live order goes out after that bar closes. Measured on setups whose next bar is adjacent: the adverse gap has median 0 and p99 USD 0.23-0.38; in **5-9% of Strict Trend 15m/30m/1H setups** the next-open fill would already violate the engine's own rules (spread > 15% of risk or reward < 2R); Range 1H 3.1%, other charts 0%.

**Last bar before a closure.** Strict Trend setups that trigger on the last bar before a weekend or the daily break: 1H 6 of 45 (13%), 15m 1 of 23, 30m 1 of 35. The observed gap against the trade went as far as USD 33.91 (15m, weekend) and 8.18 (1H). Because of the closed-market behaviour in B13 these setups first appear after reopening and are then too old to alert.

#### Spread sensitivity (base $0.30)

Setups found at each spread in 150 random instants per chart, relative to base:

| Engine / chart | $0.10 | $0.15 | $0.30 (base) | $0.50 | $1.00 |
|---|---|---|---|---|---|
| Strict Trend 1H | 84 (+25%) | 81 (+21%) | 67 | 58 (-13%) | 35 (-48%) |
| Strict Trend 30m | 61 | 60 | 55 | 44 (-20%) | 28 (-49%) |
| Strict Trend 15m | 55 | 55 | 53 | 51 | 34 (-36%) |
| Strict Trend 5m | 38 | 38 | 35 | 31 | 22 (-37%) |
| Strict Trend 1m | 18 (+38%) | 16 (+23%) | 13 | 9 (-31%) | 5 (-62%) |
| Range 1m | 71 (+73%) | 64 (+56%) | 41 | 18 (-56%) | 1 |
| Range 15m | 46 | 43 | 34 | 22 | 7 |

The live spread of this feed is ~$0.15 while the code default is $0.30, so production and any replay differ by up to +21% (Strict Trend 1H) or +56% (Range 1m) in the number of setups unless the spread is pinned. **Phase 02 must fix the spread explicitly and report a grid.**

---

## 2. Data quality findings

Source: `research/tools/fetch_mt5_history.py` (read-only: `copy_rates_from`, `copy_ticks_range`, `symbol_info`, `terminal_info`, `account_info().server` only). Audit: `research/tools/audit_data.py` -> `research/reports/data-audit.json`.

### 2.1 Source and depth

| Item | Value |
|---|---|
| Server | `MetaQuotes-Demo` (a demo feed; **not** the user's live broker) |
| Symbol | XAUUSD, digits 2, point 0.01, contract size 100, floating spread |
| Fetched | 2026-12-04 10:18 UTC |
| Rows per timeframe | M1 100,000 (2026-08-20 -> 2026-12-04, 105.8 days); M5 100,000 (from 2025-06-26, 1.4 y); M15 100,000 (from 2022-08-31, 4.3 y); M30 100,000 (from 2018-06-05, 8.5 y); H1 100,000 (from 2009-11-02, 17.1 y); H4 34,450 and D1 5,778 (from 2004-06-11); W1 1,174 (from 2004-06-06) |
| Cause of the 100,000 | every intraday timeframe stops at exactly 100,000 bars, consistent with the terminal's bars-in-chart limit (not verified in the terminal settings). H4/D1/W1 are below it and complete |
| Ticks | available for 2026-12, 11, 10, 09, 06 and 2025-12 sample windows; used only for the bid/ask checks |

### 2.2 Structure

| | M1 | M5 | M15 | M30 | H1 | H4 | D1 | W1 |
|---|---|---|---|---|---|---|---|---|
| duplicate timestamps | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| out-of-order | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| OHLC violations (high < open/close, low > open/close, <= 0, NaN) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| zero-range bars | 2 | 56 | 17 | 9 | 24 | 17 | 0 | 0 |
| zero tick-volume bars | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| largest close-to-close move (%) | 1.56 | 2.91 | 4.40 | 5.56 | 5.72 | 8.59 | 10.99 | 14.11 |

Two fetch artefacts were found and **fixed in the tool** (they are not data defects): the MetaTrader5 package reads a timezone-naive `datetime` as local time (UTC+8 here), which opened artificial 8-hour holes at page boundaries; and the terminal returns the oldest bar again when a request reaches past the first bar (1 overlapping row on M15/M30/H1, trimmed and counted in the manifest). The production bridge uses `copy_rates_from_pos` and is not affected.

### 2.3 Missing candles

Classification by gap size and what follows (server clock; weekends/holidays >= 36 h):

| | weekend / holiday | daily break | other gaps |
|---|---|---|---|
| M1 | 15 | 55 | 8 |
| M5 | 75 | 242 | 92 |
| M15 | 222 | 788 | 109 |
| M30 | 443 | 1,608 | 156 |
| H1 | 896 | 3,291 | 241 |

(Counts of gaps, not of bars. `data-audit.json` holds its own coarser classes: `multi-day`, `~1 day`, `intraday`; the three columns above split the intraday class by whether the next bar opens at 01:00 server time. Total missing bars inside intraday gaps, daily breaks included: M1 7,270, M5 5,805, M15 4,420, M30 4,201, H1 4,359.)

"Daily break" = the bar after the gap opens at 01:00 server time (a 2-hour closure, 23:00-01:00 server, 21:00-23:00 UTC in winter; 1 hour in weeks where the US and EU clocks disagree). "Other gaps" are mostly **US holiday early closes** (e.g. 2026-09-07 Labor Day and 2026-11-26 Thanksgiving, 211 minutes) and the 1-hour-break weeks. Genuine **outages**: `2025-07-03 03:00 -> 12:00` and `2025-07-04 04:00 -> 10:25` (server time, 9 h and 6 h; visible on every timeframe, so a broker/feed outage, not a fetch error). No bars are filled or interpolated anywhere.

### 2.4 Timezone

* Bars carry **server time**, not UTC. Live offset measured: newest M1 bar stamped 12:22 at 10:22 UTC -> **+2 h** (winter).
* Method for the past: the weekly open is a market fact, 18:00 US-Eastern = 22:00 UTC in US DST, 23:00 UTC otherwise. Applying a candidate offset rule to every weekly open of H1 tests the rule.
* Result (`research/src/time.mts`, `tests/research-time.test.mts`):

| Rule | weekly opens matching 22:00/23:00 UTC |
|---|---|
| **Fitted model** (US DST dates through 2020-06, EU dates from 2020-07) | **869 of 872 (99.7%)** |
| One constant +2 h (what a "current offset" gives) | 318 of 870 (36.6%) |

* The server's DST calendar **changed in 2020**: through spring 2020 the weeks where the US is on DST and the EU is not open Monday 01:00 server time; from autumn 2020 they open Monday 00:00. Between April and October both calendars say "summer", so the exact switch day cannot matter.
* Three weekly opens remain unexplained: 2012-03-12, 2012-03-19, 2026-03-09 (a 1-hour deviation each). They are listed, not forced.
* **Production exposure** (`mt5_bridge/main.py:288-290` applies the current learned offset to every bar; replayed over the last 3 years): the **150-bar scan window** contains a misstamped bar in 0.2% (1m), 0.5% (5m), 1.3% (15m), 2.6% (30m) and **5.1% (1H)** of polls; the whole fetched window does in 1.5%, 4.6%, 8.5%, 17.1%, **51.5%** and 100% (4H). Effect: the Asian-session block (00-07 UTC) and the news window are evaluated up to 1 hour off for those bars.

### 2.5 Bid / ask and spread

* **Bars are BID-based.** From 480 M1 minutes of the latest ticks and 120-minute samples on 2026-11-27, 11-04, 10-05, 09-04: mean absolute error of the bar OHLC to the tick bid = 0.000-0.0002 USD, to the tick ask = 0.39-1.55 USD; tick clock equals bar clock (shift 0). So an ask series does not exist and must be reconstructed as `bid + spread`.
* Tick quality: 0 ticks with ask < bid, 0 zero prices, 0 out of order (all sampled windows).
* **The spread is not a usable cost series.**
  * Bar `spread` field, H1 median by year: 2009-10 **0.00**, 2011 0.55, 2012 0.39, 2015 0.35, 2018 0.15, **2020-2025 0.05**, 2026 0.04. 10.25% of H1 and 36% of D1 bars have spread 0.
  * Live ticks 2026-11-27 and 11-04: constant 0.15 and 0.13 for two hours (stylised). 2026-10-05: tick median 0.37 vs bar field 0.19; 2026-09-04: tick median 0.45 (max 19.88) vs bar field 0.13.
  * The code default is 0.30, the live production spread comes from the broker tick.
* Consequence: Phase 02 must use an **explicit spread grid** (e.g. 0.15, 0.30, 0.50, 1.00 USD) and must not use the bar `spread` field as a cost.

---

## 3. Identified bugs and inconsistencies

Severity: H = changes decisions or money, M = changes what is shown or recorded, L = cosmetic or low frequency. Status: **fixed (text)** = documentation only; **open** = production behaviour unchanged because Phase 01 forbids behaviour changes.

| ID | Sev | Finding | Evidence | Status |
|---|---|---|---|---|
| B1 | M | One current UTC offset is applied to all bars | `mt5_bridge/main.py:288-290`; 5.1% of H1 scan windows affected, 51.5% of fetched windows | open |
| B2 | M | A setup can first appear ~150 bars after its trigger (window-start state in `busyUntil`) | Strict Trend 0-13%, Range 25-50% of setups; delay 118-149 bars | open |
| B3 | M | Live spread applied retroactively changes entry/stop/target of a setup poll to poll and flips the 15% rule | 66-95% of Strict Trend setups, median 0.5-0.9 USD | open |
| B4 | M | Recorder backfills every trigger of the 150-bar window, priced with the spread at recording time | `lib/server/setup-recorder.ts:108-123`; tied to B2/B3. `setup_signals` is not a live-signal log | open |
| B5 | L | Short accounting is not the mirror of a broker's: entry booked at `close - spread`, stop/target tracked on the bid | 173 shorts, mean +0.033 R, 0 outcome flips; pinned in tests | open |
| B6 | L | Fill at the trigger close; next-open fill breaks the engine's own rules in 5-9% of 15m-1H Strict Trend setups | section 1.4 | open |
| B7 | M | Range engine lacks the news window, Asian-session block and stretch limit; its direction test is ADX 20 without the 20-EMA check | `range-engine.ts` vs `engine.ts`; comments claimed "same test as engine.ts" | docs **fixed (text)**; behaviour open |
| B8 | M | News calendar covers 2026-01 .. 2027-12 only (CPI only from 2026-11-10): the gate blocks nothing before and silently after | `lib/signal/calendar.ts` | docs fixed; behaviour open |
| B9 | M | README and the engine header said ADX 20 for the direction and trading charts; code uses 25 and 22, plus EMA-side, 2 ATR stretch, Asian block, 15% spread rule | `SETUP_RULES`; README gates paragraph; `engine.ts` header | **fixed (text)** |
| B10 | M | UI tooltip (`strategy.explain`, EN and MN) still described the removed Multi-Strategy engine and "four books" | `StrategySwitcher.tsx` -> `lib/i18n/dictionary.ts`; rule text said "four books" | **fixed (text)** |
| B11 | L | Dead copy for the removed multi engine remains in the dictionary (`multi` entries around lines 867, 1042-1088) | grep | open (not user-visible) |
| B12 | M | README called the public track record "the evidence"; it is a backfilled log (B4) | README limits paragraph | **fixed (text)** |
| B13 | M | With no forming bar (market closed) the engine treats the newest **closed** bar as forming and never evaluates it; its setup surfaces after reopening, too old to alert | `engine.ts: closed = bars.length - 1`; probe and test; 13% of H1 Strict Trend setups sit on such a bar | open |
| B14 | L | Flag detector has no parallel-trendline / slope-against-trend / volume check; pole starts at the lowest low of <= 12 bars, not at the "original breakout point" | Murphy ch. 6 vs `detectors.ts` | open (a provenance gap, not a defect) |

Not bugs, but must be remembered: no look-ahead found; long accounting exact; alerts protected by a 20-minute freshness window.

---

## 4. Book methodology verification

### 4.1 Kevin Davey, *Building Winning Algorithmic Trading Systems*

| Davey principle (location in the extracted text) | Status in this project after Phase 01 |
|---|---|
| Reserve **10-20% of the data, usually the most recent, as out-of-sample** and evaluate only after development (ch. 5, Fig. 5.4) | **Not yet done.** The dataset is fetched; no split exists. Must be fixed before Phase 02 runs anything (section 8) |
| **Walk-forward** is the aggregate of many out-of-sample periods; optimised results degrade out of sample, walk-forward stays flat (ch. 13) | Not applicable until a parameter is optimised; the setups are fixed, so a walk-forward over fixed rules is a rolling-origin stability test |
| **Commissions and slippage must be in the test**, "added later" is wrong (ch. 6) | Spread is modelled (constant 0.30 default); **commission and slippage are not**, and the spread data is not a cost series (section 2.5). Phase 02 needs a grid |
| Bid/ask: a test on the bid assumes a fill the broker will not give (ch. 6) | Found and quantified: bars are bid-based; shorts are mis-accounted (B5) |
| Data is "burned" by looking at it (ch. 11/12: testing all the data) | The audits above looked at **data structure and code behaviour**, not at setup outcomes. The only outcome-related numbers are accounting-difference diagnostics (no win rate, no expectancy). Keep it that way until the OOS reserve is cut |
| **Monte Carlo** after walk-forward, then **incubation** (ch. 14, 19) | Future phases |
| Enough trades to be meaningful (ch. 12-13, no fixed number) | Sample sizes are measured in section 8; per-pattern counts are small |
| Keep the rule set simple; avoid curve fitting (ch. 11) | The setups have no fitted parameters; the numeric thresholds are developer-defined (4.2) and must be treated as such |

### 4.2 Provenance: book rule vs developer-defined number

Legend: **B** = the book's own rule; **BA** = book rule adapted (another timeframe, unit or trigger wording); **S** = the engine replaces the book rule; **D** = developer-defined number with no book source; **-** = book element not implemented.

| Component | Book (source) | Engine | Class |
|---|---|---|---|
| **Flag**: prior sharp, almost straight move | Murphy ch. 6: "sharp and almost straight line move" | pole <= 12 bars, >= 3 ATR, >= 60% up bars | **D** thresholds for a B idea |
| Flag shape | parallel trendlines sloping against the trend; volume dries up, then builds on breakout; 1-3 weeks | 3-15 bars below the pole top; retrace <= 50% of the pole; no slope, no volume check | **BA / D / -** |
| Flag trigger | penetration of the upper line | first close above the flag's highest high | BA |
| Flag stop | not prescribed | below the flag low minus (spread + 0.1 ATR) | **D** |
| Flag target | pole height measured from the move's original breakout point, projected from the flag breakout | pole height (lowest low of <= 12 bars to the top) from `flagHigh` | BA |
| **False breakout**: 20-high, 2-low within 3, retake within 3 | Lien ch. 9, **daily** charts: "20-day high ... 2-day low ... within three days" | the same counts, in bars of any chart (1m to 1H); retake must be a **close** | **BA** |
| False breakout stop | "a few pips below the original two-day low" | shakeout low minus (spread + 0.1 ATR) | BA / D |
| False breakout exit | trailing stop **or** take profit at 2x risk | fixed 2R | B (one option) |
| **Perfect order**: 10/20/50/100/200 SMA stack | Lien ch. 9, **daily**: "10-day ... 200-day SMA"; ADX ideally > 20 and rising | the same stack in bars of any chart | **BA** |
| Perfect order entry | buy five candles after formation if it still holds | exactly `formation + 5`, holds on every bar between | B |
| Perfect order stop | low of the formation day | low of the formation bar minus (spread + 0.1 ATR) | B / D |
| Perfect order exit | exit when the order no longer holds | fixed 2R target | **S** |
| **Range**: support/resistance, ADX < 20 means range-bound | Murphy ch. 4; Lien ("ADX less than 20 ... weak trend ... range-bound") | 60-bar window, pivot strength 2, tolerance 0.3 ATR, >= 2 touches, width >= 2.5 ATR, <= 3 closes outside, close location >= 0.5, stop buffer 0.25 ATR, target buffer 0.1 ATR, confidence checklist >= 60 | B for the idea; **D** for every number |
| Direction chart ADX > 25 and rising 3 bars, DI side, close on the side of its 20 EMA | Lien: ADX > 20 as a trend filter (perfect order only) | 25; 3 bars; EMA check | **D** |
| Trading chart ADX > 22 | - | 22 | **D** |
| Trigger within 2 ATR of the 20 EMA | - | 2 ATR | **D** |
| Reward >= 2R; spread <= 15% of risk | Lien 2x risk exit (false breakout only) | both rules on every setup | D / B |
| News window -30/+15 min around CPI, FOMC, payrolls; scalp blocked 00-07 UTC | - | as stated | **D** |
| Scan window 150 bars; pending range 3 ATR | - | as stated | **D** |
| Timeframe pairing 1m->15m, 5m->1H, 15m->1H, 30m->4H, 1H->4H | Murphy: higher timeframe context (principle) | the mapping | BA / D |

The books' pattern rules are written for **daily** charts. The project applies them to 1-minute through 1-hour bars; there is no evidence in the books that the rules transfer, and the 200-bar SMA of a 1-minute chart spans 3.3 hours. That is the central methodological question for Phase 02.

---

## 5. Files changed

New (research environment, tests, docs):

* `research/README.md`, `research/tools/fetch_mt5_history.py`, `research/tools/audit_data.py`
* `research/src/time.mts`, `feed.mts`, `audits.mts`, `run-phase01.mts`, `sample-sizes.mts`
* `research/reports/data-audit.json`, `implementation-audit.json`, `sample-sizes.json`
* `tests/research-isolation.test.mts`, `tests/research-time.test.mts`, `tests/research-audits.test.mts`
* `docs/research/phase-01-report.md` (this file)

Modified, **text only** (no rule, parameter or behaviour changed; the golden snapshot is unchanged):

* `.gitignore`: `research/data/` (raw data stays out of git)
* `README.md`: gates paragraph (ADX 25/22, EMA side, stretch, Asian block, 15% spread rule, Range gates, calendar coverage), limits paragraph (no validated backtest, track record is backfilled)
* `lib/signal/setups/engine.ts`: header comment (gates)
* `lib/signal/setups/range-engine.ts`: header and `directionAt` comments (differences from `engine.ts`)
* `lib/signal/engine.ts`, `components/dashboard/NewsPanel.tsx`: comments (the news gate belongs to Strict Trend only)
* `lib/i18n/dictionary.ts`: 4 user-visible strings (the strategy tooltip no longer describes a removed engine; "four books" -> "the books (Murphy, Lien)"; alerts statement), English and Mongolian

Untouched on purpose: `mt5_bridge/*` (the owner's uncommitted changes), every production engine and API.

---

## 6. Test results

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm test` | **77 tests, 77 pass, 0 fail** (19 new for Phase 01, 58 existing including the strict-engine golden snapshot, which is unchanged) |
| Isolation (7 tests) | nothing the app ships imports `research/`; research imports only the allowlist; the allowed modules are free of server/alert/network code transitively; no network/process/order capability; writes only under `research/reports`; the MT5 fetch tool is read-only; raw data is git-ignored; `PRODUCTION_BARS` equals `MT5_BARS` |
| Time model (5 tests) | US dates through 2019, EU dates from late 2020, +2 on 2026-12-04, winter/summer for every year 2009-2026, a constant offset is wrong by 1 h in summer |
| Audit tools (7 tests) | look-ahead absent in both engines on 5 seeds x 3 chart pairs; **negative control detects injected look-ahead**; the live slice contains no future; repaint statistics; long accounting equals strict execution; short accounting differs by one spread; newest-closed-bar behaviour pinned |
| Real-data audits | `research/reports/implementation-audit.json` (full run, 10 engine/chart pairs, 8,000-12,000 polls each, 150 instants for look-ahead and spread sensitivity) |

Honest caveats: the audits cover one history (a demo feed); the replays use the bar `spread` field as a proxy for the tick spread; sample sizes in the repaint tables are small for the 1m and 5m charts (12-26 setups).

---

## 7. Remaining limitations

1. The data is a MetaQuotes **demo** feed. Spreads, outages and the DST behaviour describe that feed; the owner's live broker will differ. A retail-broker export for the same period would be the better Phase 02 source if available.
2. Depth: M1 105 days, M5 1.4 years; only M30/H1 (8.5/17 years) allow multi-regime tests, only H1 covers 2009-2011 and 2020.
3. No ask history, no real tick spread history older than the sampled windows, no volume other than tick volume.
4. No historical news calendar: the news gate is inactive before 2026 in any replay (B8). A historical calendar must be sourced, not invented.
5. The timezone model has 3 unexplained weeks and assumes the calendar switched once, in 2020.
6. Repaint statistics use a spread proxy and one engine version; they describe the code today.
7. Not audited: pending setups, active selection, verdict, alignment, bridge endpoints other than candles, the dashboard.
8. Costs other than spread (commission, slippage beyond the next-open gap, swap) are not modelled.
9. Out-of-sample reserve not yet cut (by design: nothing was optimised or evaluated).
10. B1-B8 and B13 are open in production; Phase 01 documented them and changed no behaviour.

---

## 8. Readiness for Phase 02

### 8.1 What exists (counts only, no outcomes)

`research/src/sample-sizes.mts` ran the unchanged engines over the whole fetched history (first poll of every bar after a 250-bar warm-up, constant spread $0.30, news calendar inactive before 2026) and counted **distinct setups**. This answers "is there enough data?", not "does it work?". Source: `research/reports/sample-sizes.json`.

| Chart | Window (UTC) | Strict Trend | flag L/S | false breakout L/S | perfect order L/S | Range bounce (L/S) |
|---|---|---|---|---|---|---|
| 1H | 2009-11 -> 2026-12 | **311** | 53 / 34 | 26 / 14 | 84 / 100 | **278** (107 / 171) |
| 30m | 2018-06 -> 2026-12 | **210** | 25 / 18 | 24 / 11 | 61 / 71 | **296** (108 / 188) |
| 15m | 2022-09 -> 2026-12 | **250** | 33 / 31 | 28 / 23 | 64 / 71 | **235** (85 / 150) |
| 5m | 2025-06 -> 2026-12 | **144** | 16 / 17 | 13 / 14 | 24 / 60 | **332** (117 / 215) |
| 1m | 2026-08 -> 2026-12 | **85** | 3 / 9 | 6 / 12 | 20 / 35 | **271** (142 / 129) |

Strict Trend per year on 1H is 2-26 (typically 11-26); on 15m it grows from 21 (2022, partial) to 65 (2026).

### 8.2 What the counts mean for Phase 02

1. **The smallest cells are very small.** A per-pattern, per-side test is under 30 setups on 1H false breakout (26/14), 30m flag (25/18), 5m flag and false breakout (13-17), and 1m everything (3-35). Davey gives no fixed minimum, but conclusions from a few dozen trades are statistically weak; Phase 02 must report confidence intervals and must not rank patterns on those cells.
2. **Charts are not independent samples.** The same market move produces setups on several charts (30m and 1H share 8.5 years; 15m, 5m, 1m sit inside them). Counts must not be added across charts, and a "robust across timeframes" claim needs a stated overlap treatment.
3. **Only 1H and 30m cover several regimes** (2009-2026: the 2011 peak, 2013 crash, 2020 spike, 2022-2026 rally). 1m covers 3.5 months of one trend, so a 1m test is a smoke test, not validation.
4. **A 10-20% out-of-sample reserve leaves very little on the intraday charts.** 15% of the 1H Strict Trend sample is ~47 setups; of 5m, ~22; of 1m, ~13. Define the reserve in time (most recent 15% of calendar time per chart), freeze it and record the boundary **before** any outcome is computed.
5. **Range is the largest sample but has the weakest provenance** (every numeric rule is developer-defined, section 4.2) and is never alerted.
6. **A $0.30 spread over 17 years is not a constant.** Gold traded near $1,100 in 2009 and far higher now; Phase 02 should express the cost in R or ATR terms as well as dollars, and run the grid.

### 8.3 Verdict

**Ready to start Phase 02, with conditions.** Data, time conversion, look-ahead safety and an isolated environment are in place. These must be decided or done **first**, in this order:

1. **Freeze the question.** State exactly which claim is tested (e.g. "positive expectancy after a stated cost grid on 1H/30m") and fix every parameter at its production value. No optimisation, no DXY/10Y gates, no new setups.
2. **Cut and lock the out-of-sample reserve** (time-based, most recent) and log its boundary in `research/reports/` before computing any outcome. Phase 01 computed none.
3. **Choose the cost model:** a spread grid (e.g. $0.15 / 0.30 / 0.50 / 1.00); the short side executed on the ask (strict execution, section 1.4); next-bar-open fills as the pessimistic variant; slippage as a separate grid. Do not use the bar `spread` field.
4. **Decide how the engine is replayed:** poll-by-poll (reproduces B2, B3, B13) versus a first-sight replay priced with a pinned spread. Validate on first-sight signals and report the difference as a known property of the product, not as an edge.
5. **Resolve the data-source question:** the demo feed's spreads and outages are not the owner's broker. If a retail-broker export exists, use it for cost calibration; otherwise label every result "demo feed, spread modelled".
6. **Source a historical news calendar**, or exclude news-window logic from historical results explicitly (B8).
7. **Decide on the open production findings** (B1-B5, B7, B13) with the owner. They are behaviour changes and need an explicit decision and a golden-snapshot update; Phase 01 deliberately made none. B1 (single bridge offset) and B13 (newest closed bar skipped when closed) are the most likely to change what the user sees.

Not recommended: any win-rate or expectancy claim from the existing track record (`setup_signals`), and any conclusion from 1m or 5m alone.

---

## Appendix: how to reproduce

```bash
python -I research/tools/fetch_mt5_history.py          # needs MT5 logged in; read-only
python -I research/tools/audit_data.py                 # -> reports/data-audit.json
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-phase01.mts      # ~8 min
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/sample-sizes.mts     # ~20 min
npm run typecheck && npm test
```

Raw data (`research/data/raw`) is git-ignored. The numbers come from the fetch of 2026-12-04 10:18 UTC and will shift slightly with a later fetch (new bars; the 100,000-bar window moves).

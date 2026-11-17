# Multi-regime engine optimization: protocol (written before any optimization result was produced)

Goal: more valid BUY/SELL signals, a better win rate, shorter holds and early profit-taking, as improvements to the
existing multi-regime engine. There is no new engine. This file fixes how the changes are made and how they are judged.
It must not be edited after the validation run.

## Data roles

| Role | Data | Use |
|---|---|---|
| **Development** | MT5 broker history (MOTCapital demo), 2023-08-07 → 2025-07-25 (the first 60%, already used for bug-finding) | Every diagnosis (rejection audit, win-rate analysis, range and breakout/reversal analysis) and every change decision. |
| **Consumed holdout** | MT5 2025-07-26 → 2026-11-17 | **Not used for any decision.** Reported for transparency only. |
| **Validation (untouched)** | Dukascopy XAUUSD 1-minute bid/ask, **2020-01-01 → 2023-07-31** (2019-10-01 onward only as indicator warm-up) | Run **once**, after every change is frozen: existing engine vs optimized engine. Never looked at before this run. |
| **Forward test** | Live MT5 demo data after the freeze | Promotion to primary still requires [forward-validation-plan.md](forward-validation-plan.md). |

Dukascopy timestamps are UTC. Signal charts are built from the 1-minute bars:
- 5m to 1H on the UTC grid;
- 4H and 1D on the New York 17:00 close, like the broker's server day;
- 1W from Monday.

Caveat: the only earlier contact with this period is the Strict Trend engine's 1D chart on GC=F *futures* daily bars, in
the first (GC=F) backtest. No intraday data and no multi-engine result from 2020–2023 has been seen.

> **Amendment (2026-11-17), before any validation result was produced.** Dukascopy rate-limited the download (HTTP 429:
> about one file a minute, about a day for the full period).
> - The validation data is therefore **HistData.com XAUUSD 1-minute bid bars** for the same, still untouched period
>   (2020-01-01 → 2023-07-31, 2019 as warm-up).
> - Their timestamps are EST without daylight saving (UTC−5) and are converted to UTC.
> - HistData has no ask quotes. The entry spread is the larger of $0.30 and the median spread measured on the
>   Dukascopy days already downloaded (bid and ask, late 2019).
> - Nothing else changes: period, execution model, systems and criteria.

## Execution model (both engines, all data)

- Entry is the trigger bar's close plus the spread. The spread is:
  - development data: $0.30;
  - validation data: the larger of $0.30 and the median Dukascopy spread of that data.
- Commission $0.07/oz and slippage $0.10/oz are deducted from every trade. Every result is reported **after** these
  costs: a trade is a win only if its net R is above 0.
- Stops and targets are checked on **1-minute bars** after the entry; when one minute touches both, the stop counts.
- Management decisions (early exit, profit lock, trailing update, time exit) are made only at the close of the signal
  timeframe's bar, on information known then.
  - They execute at the **next 1-minute bar's open** (no intrabar foresight).
  - A new stop level applies from the next minute.
- The initial stop is never widened.

## Change rule (development data only)

A change is kept only if, on the development period:
- it raises net expectancy, or raises the trade count without lowering net expectancy by more than 0.02 R;
- it does not lower the profit factor.

Every change is logged with its development numbers in [optimization-report.md](optimization-report.md).

## Validation criteria (untouched period; optimized vs existing; written now)

The optimized version is reported as **better** only if all of these hold:

1. Net expectancy is above 0 R and at least the existing engine's.
2. Profit factor ≥ 1.15.
3. Trade count ≥ the existing engine's (at least as many valid opportunities).
4. Win rate (net) at least 5 percentage points above the existing engine's.
5. Average holding time is shorter than the existing engine's.
6. Maximum drawdown ≤ 1.25 × the existing engine's.
7. Net expectancy is above 0 in at least 4 of 6 equal folds of the validation period.

## Decisions frozen on the development data (recorded before the validation run)

All of these were decided on MT5 2023-08 → 2025-07 only. The numbers are in
[optimization-report.md](optimization-report.md).

**Optimized engine** (`lib/signal/multi/config.ts`):
- `OPTIMIZATION.asiaTrendBlock = true`
- `OPTIMIZATION.dailyAlignment = true`
- `GUARD_CONFIG.maxOpenTrades = 3`
- `GUARD_CONFIG.maxConsecutiveLosses = 6`

**Existing engine** (`EXISTING_ENGINE` + `EXISTING_GUARD`): no filters, a streak of 4, at most 2 open, fixed exits.

**Unchanged:** routing, R:R floors, spread limits, range detection and the module rules. The audit showed that every
filter-rejected group of trades had a negative expectancy except Volatility Expansion's routing group, whose valid
members failed validation for other reasons.

**Exits.** No management rule passed the change rule. Two optimized profiles are validated against the same 7
criteria:
- **(a) optimized, fixed exits** (the primary candidate);
- **(b) optimized, quick-profit exits** (time exit + retracement exit).

The consumed MT5 holdout is reported alongside, for transparency only.

Passing these doesn't make the engine primary: production stays on `DECISION_ENGINE=legacy` until the forward-test plan
is also passed.

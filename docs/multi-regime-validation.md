# Multi-regime engine: validation protocol (written before the v2 backtest was run)

This file fixes, **before** any result of the upgraded engine ("v2") is seen, how it will be tested and what it must
achieve to become the dashboard's primary decision engine. The thresholds below are not to be changed after
the results are known. If v2 fails them, the previous decision engine stays primary (`DECISION_ENGINE=legacy`).

## Data

- Broker MT5 history of XAUUSD from the local MetaTrader 5 terminal (MOTCapital demo server):
  - M5, M15, M30, H1, H4, D1 and W1, August 2023 to November 2026;
  - per-bar recorded spread.
- Downloaded by `scripts/backtest/fetch_mt5_history.py` (read-only `copy_rates_range`).
- **Time zone.** MT5 bars are stamped in the broker's server time, and the broker moves its clock for daylight
  saving (not always on the US or EU dates), so `scripts/backtest/measure_mt5_offsets.py` measures the offset for
  every trading week:
  - **Measured:** the H1 returns are correlated with Yahoo GC=F H1 returns (UTC timestamps), and the best shift is
    used where it is decisive.
  - **Fallback:** the New York daylight-saving rule.
  - **Current week:** the live tick's offset.
- The 1m chart isn't part of the backtest (data volume). The Strict Trend engine's 1m setups are therefore not tested.

## Split

| Part | Period | Use |
|---|---|---|
| Development | first 60% of the M15 history (Aug 2023 – about Jul 2025) | may be looked at to find **bugs** (e.g. a module that never fires), not to tune thresholds |
| Holdout (out-of-sample) | last 40% (about Jul 2025 – Nov 2026) | judged once, with the criteria below |
| Walk-forward | the whole period in 6 consecutive, equal folds | consistency: how many folds are positive |

No parameter of v2 is fitted to data. Every threshold is chosen a priori, from the books or as an engineering rule,
and written in `lib/signal/multi/config.ts`. "Walk-forward" therefore means a rolling out-of-sample evaluation of
fixed rules; there is no re-fitting.

## Costs

- Spread inside every entry: **$0.30**, the app's own assumed spread (`SETUP_RULES.spread`).
- Commission $0.07/oz and slippage $0.10/oz per trade.
- A bar touching both the stop and the target counts as a loss.

> **Amendment (2026-11-17), made before any holdout result was produced.** The original plan used the 75th percentile
> of the recorded MT5 bar spreads. A development-period run (holdout data not loaded) showed that percentile is
> $0.11, below the live quotes seen today ($0.17), because MT5 records each bar's minimum spread.
> - The test now uses the higher, more conservative $0.30.
> - The recorded 75th-percentile spread is reported as a sensitivity check only. It doesn't decide activation.
> - No result of either engine on the holdout had been seen when this was changed.
## Systems compared

- **A. Original engine:** every Strict Trend setup, exactly as the previous primary engine generated them.
- **B. Multi-strategy engine v2:** the primary decision as it would be alerted. Each time a new setup becomes the
  selected one it is one trade, with the daily-loss and consecutive-loss guards applied.
- **C. Trend:** B's trades triggered in a TRENDING regime.
- **D. Range:** B's trades triggered in a RANGING regime.
- **E. Breakout and reversal:** B's trades triggered in BREAKOUT or REVERSAL regimes.
- Each is broken down by BUY / SELL, timeframe and session.

## Activation criteria for B (holdout period; all must hold)

1. At least **60 trades**.
2. Net expectancy **> 0 R** per trade (after spread, commission and slippage).
3. Profit factor **≥ 1.15**.
4. Net expectancy **not lower than A's** on the same holdout period by more than **0.05 R**.
5. Maximum drawdown **≤ 1.5 × A's** holdout maximum drawdown, or ≤ 15 R, whichever is larger.
6. Walk-forward: net expectancy **> 0 in at least 4 of the 6 folds**.

If any criterion fails:
- v2 is **not** activated as primary, and `DECISION_ENGINE` stays `legacy`;
- the new engine is still shipped, selectable on the dashboard and with alerts available behind their switches, so
  it can be forward-tested on live MT5 data.

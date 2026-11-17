# Forward validation plan (pre-registered)

This plan was written before any forward data existed. The multi-regime engine stays **non-primary**
(`DECISION_ENGINE=legacy`) until it passes this plan. The original Strict Trend engine remains the production decision
source.

## What is frozen

- **Code.** The engine code in `lib/signal/multi/` and `lib/signal/setups/`, identified by the fingerprint the forward
  run prints (`engineFingerprint()` in `scripts/backtest/mt5-backtest.mts`).
  - Fingerprint at freeze (2026-11-17): **`aaf38eb2b23a7cf9`**. The forward run prints the current fingerprint; if it
    differs, the forward clock restarts.
  - Forward start: **2026-11-18**.
  - Any change that alters signals restarts the forward period at the date of that change.
  - Alert policy (`VALIDATED_FOR_ALERTS`), dashboard text and documentation don't count.
- **Settings.** The optimized settings in `config.ts` (`OPTIMIZATION`, `GUARD_CONFIG`) and exit profile **fixed**.
  Quick-profit is reported alongside.
- **Prior results are not reused.** The development period, the consumed MT5 holdout and the Dukascopy validation have
  all been seen. None of them counts toward this plan.

## Data and how to run

- **Data:** the broker's MT5 demo (MOTCapital) XAUUSD history from the **freeze date onward**, downloaded from the
  local terminal, read-only.
- **Run:**

  ```
  python -I scripts/backtest/fetch_mt5_history.py
  python -I scripts/backtest/measure_mt5_offsets.py
  FORWARD_FROM=<freeze date> npm run backtest:mt5
  ```

- **Output:** `.backtest-data/forward-report.json`.
- **Costs:** $0.30 spread in every entry, plus $0.07 commission and $0.10 slippage per trade. Stops before targets.
- **Cadence:** monthly evaluation periods (calendar months, UTC).

## Families, each tested independently (its own book: guard and no-hedging apply within the family)

| Family | Contents |
|---|---|
| Range | Setups triggered in a RANGING regime (Mean Reversion, Liquidity Sweep reversals) |
| Breakout + Reversal | Setups triggered in BREAKOUT or REVERSAL regimes |
| Trend | Setups triggered in a TRENDING regime |
| FVG | The FVG module alone, investigated separately, because it lost most before the filters |
| Full engine | The complete multi-regime book, which is what would become primary |

BUY and SELL are reported separately for every family, and every family is broken down by regime.

## Promotion criteria

All must hold, on forward data only.

**A family is promoted to "validated"**, so that its module can be added to `VALIDATED_FOR_ALERTS` for optional alerts,
when:
1. there are at least **50 forward trades**;
2. net expectancy is **> +0.10 R** per trade and profit factor **≥ 1.20**;
3. at least **3 consecutive** monthly periods have positive net R, and at least **two-thirds** of all monthly periods
   are positive;
4. neither side is a drag: BUY and SELL each have net expectancy **> −0.05 R**, for any side with at least 20 trades;
5. no single month's drawdown exceeds **10 R**.

**The full engine becomes eligible for `DECISION_ENGINE=multi`** when:
1. there are at least **100 forward trades** over at least **6 calendar months**;
2. net expectancy is **> 0**, profit factor **≥ 1.15**, and net expectancy is **not below** the original Strict Trend
   engine's over the same forward period;
3. at least **4 of 6** (or two-thirds of all) monthly periods are positive, including the last **3 consecutive**
   months;
4. maximum drawdown is **≤ 1.5×** the original engine's over the same period;
5. BUY and SELL each have net expectancy **> −0.05 R** (each with at least 20 trades).

Meeting these criteria makes the engine *eligible*. Switching it to primary remains a human decision, made with a
rollback plan (`DECISION_ENGINE=legacy`).

## FVG investigation (separate track)

- **Allowed:** breakdowns by timeframe, regime, side, session, gap size and gap age.
- **New FVG variants:** must be written down here as a **new hypothesis, dated**, *before* they are tested. They are
  judged only on data after that date.
- **Not allowed:** tuning FVG on any data that has already been seen.

## Hypotheses from the 2020–2023 validation (observed, not yet tested)

These were seen in the one-time validation run ([optimization-report.md](optimization-report.md) §8). They are **not**
results. Each must be confirmed on forward data with the criteria above before anything changes.

1. **Range family.** Range trades were positive in 2020–2023 (+0.21 R, 39 trades) but negative in 2023–25 development
   (−0.18 R, 19). They may suit choppy, falling periods: track them by the daily-trend state.
2. **Session effects are unstable.** Asia was the worst session in development and positive in 2020–2023. The Asian
   block stays (it's decided), but it is re-checked forward, side by side with the unfiltered engine.
3. **FVG** with the filters was positive in development (+0.21 R on its own) but lost in 2020–2023 (−0.53 R, 41
   trades), and it lost before filtering in both. It is unstable: a candidate for switching off
   (`STRATEGIES_DISABLED=fvg`) if forward data agrees.
4. **Trend methods** lost in 2020–2023 (−0.16 R). A positive edge in one period (2023–25) may be regime-specific.

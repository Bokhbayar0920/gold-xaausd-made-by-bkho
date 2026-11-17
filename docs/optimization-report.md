# Multi-regime engine optimization: report

Protocol: [optimization-protocol.md](optimization-protocol.md). Validation results: [optimization-validation.md](optimization-validation.md).

**Where the numbers come from.** Everything in this file comes from the **development data**: MT5 broker history
2023-08-07 → 2025-07-25, with the holdout cut off before any computation (`npm run optimize:dev`, which writes
`.backtest-data/optimize-dev.json`).
- Stops and targets are simulated on 1-minute MT5 bars, and every R is **net** of the $0.30 spread, $0.07 commission
  and $0.10 slippage.
- The consumed holdout was not used for any decision.

## 1. Why setups are rejected, and whether the filters are too strict

For every candidate setup of every strategy, the audit recorded the first reason it was rejected, then simulated it
anyway with its own levels. A filter is "unnecessarily restrictive" only if the trades it removes are about as good as
the ones it keeps.

| Strategy | Largest rejection groups (candidates, net expectancy of the rejected trades) | Verdict |
|---|---|---|
| Strict Trend | taken 221 (+0.01 R); valid but not taken 121 (+0.03 R); routing 40 (−0.21 R); net R:R < 1.5: 30 (+0.11 R); spread 9 (+0.39 R) | Small groups; no change (the net-R:R and spread floors protect against cost blow-ups) |
| FVG | routing 2,344 (−0.20 R); R:R < 2: 1,497 (−0.14 R); against direction 489 (−0.22 R); spread 425 (−0.31 R) | Filters remove losers: keep |
| Liquidity Sweep | routing 3,189 (−0.23 R); R:R < 2: 1,262 (−0.14 R); spread 898 (−0.34 R) | Keep |
| Asian Range | routing 1,206 (−0.15 R); R:R < 2: 27 (−0.28 R) | Keep |
| Mean Reversion | routing 292 (−0.20 R); R:R < 2: 31 (−0.40 R) | Keep |
| Volatility Expansion | R:R < 2: 693 (−0.06 R); routing 353 (+0.05 R, but those also fail the R:R floor) | Keep (their positive result comes from sub-2:1 targets with a 50% win rate) |

**Conclusion.** Loosening the routing, R:R or spread filters would add trades that lose money after costs. One rule
did block valid, equally good signals: the **losing-streak guard**. It paused trading after 4 losses, which at a ~27%
win rate is routine. It blocked 103 valid signals that were no worse than the ones taken.

## 2. What drives the win rate (valid setups, development data)

| Factor | Finding |
|---|---|
| **Session** | Trend / breakout signals triggered in the **Asian session (00–07 UTC)**: 100 trades, 17% won, **−0.47 R** (PF 0.46). The same on every chart (5m −0.25, 15m −0.48, 30m −0.66, 1H −0.50) and strategy (Strict −0.56, FVG −0.50). London +0.08 R, New York −0.01 R, overlap −0.01 R. |
| **Daily trend** | Signals with the daily 50-EMA slope: **+0.15 R** (311 trades). Against it: **−0.27 R** (276). The same sign within BUYs (+0.14 vs −0.07) and within SELLs (+0.48 vs −0.30), so it isn't just the bull market. The 4H slope shows the same, weaker. |
| BUY vs SELL | BUY +0.12 R, SELL −0.27 R. **Not used as a filter.** On the consumed holdout the sign was reversed (SELL better), so it reflects the period's trend, which the daily-alignment rule already follows. |
| Entry lateness | Entries within 0.5 ATR of the 20-EMA: −0.27 R; 1–2 ATR away: +0.03 R; over 2 ATR: +0.08 R. Late entries were **not** the problem; entries in chop near the average were. Not made into a rule (no a-priori basis, and it overlaps with the daily filter). |
| Range location | Range trades are too rare to split (20 in two years). |
| By strategy and regime | Strict Trend @ trending +0.02 R (325); FVG @ trending −0.20 R (144); Asian Range @ breakout +0.01 R (51); Mean Reversion @ ranging −0.29 R (17). |

## 3. Changes made (each decided on development data, under the change rule)

| Change | Trades | Win | PF | Net R / trade | Max DD |
|---|---|---|---|---|---|
| Existing engine | 382 | 27% | 0.94 | −0.05 | 40.5 R |
| + Asian-session block (trend / breakout only, charts ≤ 1H) | 348 | 29% | 1.00 | 0.00 | 42.1 R |
| + daily-trend alignment (trend / breakout / continuation) | 250 | 32% | 1.15 | +0.11 | 19.3 R |
| + both filters | 224 | 33% | 1.26 | +0.18 | 20.2 R |
| + both, at most 3 open (was 2) | 226 | 34% | 1.29 | +0.20 | 20.2 R |
| **+ both, 3 open, losing-streak guard 6 (was 4)** = **optimized** | **245** | **35%** | **1.35** | **+0.24** | 21.2 R |

Guard 6 losses over 12h gave the same result as over 24h, so the 24h cooldown stays. A guard of 8, or none, was
slightly worse.

Where the effect shows up, with each family replayed as its own book:

| Family | Existing | Optimized |
|---|---|---|
| FVG alone | −0.12 R (139) | **+0.21 R** (64) |
| Trend | −0.05 R (362) | **+0.24 R** (190) |
| Breakout + reversal | 0.00 R (68) | +0.04 R (32) |
| Range | −0.18 R (19) | −0.18 R (19), unchanged |

## 4. Early profit-taking

All the exit rules were implemented (`lib/signal/multi/exits.ts`), the same code live and in the backtest. Each was
then tested on the optimized signals, with stops and targets on 1-minute bars and market exits at the next minute's
open:

| Exit rules (optimized signals) | Trades | Win | PF | Net R / trade | Max DD | Avg hold |
|---|---|---|---|---|---|---|
| **Fixed stop and target** | 245 | 35% | **1.35** | **+0.24** | 21.2 R | 11.3 h |
| + break-even (stop to entry + costs at +1R) | 260 | 25% | 1.20 | +0.10 | 18.8 R | 7.6 h |
| + profit lock (+0.5R locked at +1.5R) | 259 | 42% | 1.21 | +0.12 | 20.8 R | 8.7 h |
| + trailing stop (from +2R) | 258 | 38% | 1.16 | +0.11 | 21.6 R | 8.7 h |
| + early profit exit (≥0.5R net + exhaustion sign) | 264 | 46% | 1.04 | +0.02 | 21.5 R | 6.0 h |
| + early profit exit at ≥1.0R net | 263 | 40% | 1.09 | +0.06 | 21.9 R | 7.3 h |
| + retracement exit | 259 | 48% | 1.22 | +0.12 | 18.0 R | 7.2 h |
| + invalidation exit | 247 | 36% | 1.13 | +0.08 | 21.3 R | 9.8 h |
| + time exit | 258 | 42% | 1.27 | +0.16 | 18.3 R | 7.8 h |
| **time + retracement ("quick-profit")** | 259 | **50%** | 1.25 | +0.13 | **17.7 R** | **6.6 h** |
| all rules | 268 | 46% | 0.92 | −0.04 | 18.5 R | 5.1 h |

**Finding.** Every early-exit rule raises the win rate and shortens holds, and every one **lowers** net expectancy.
These setups pay through a minority of large winners (average win +2.6 R against an average loss −1.05 R). Taking
small net profits early cuts exactly those winners, and costs are a larger share of a small win.

Consequence:
- The default exit profile stays **fixed** (`EXIT_PROFILE=fixed`).
- **quick-profit** is available for anyone who prefers ~50% winners and shorter holds at a lower expectancy. It is the
  least costly early-profit profile.
- **full** exists for analysis. It wasn't adopted.

## 5. Range strategy (20 holdout trades): why so few

- Range trades need three things at once:
  - a detected range with tested edges (`findRange`);
  - a **ranging** regime on the same chart;
  - a qualifying entry near the edge (band touch with RSI stretch or divergence, or a false breakout).
- Mean Reversion fired 292 times while the regime read *trending*, *unclear* or *high volatility*. Routing correctly
  refused them: they averaged **−0.20 R**.
- The 17 valid range trades also lost (−0.29 R).
- No part of the range logic shows evidence that it is rejecting *good* trades. Loosening it would only add losing
  trades.
- **No change was made.** More range signals would need a different hypothesis, pre-registered and tested on new data.

## 6. Breakout and Reversal

Replayed as their own book:
- Existing: 68 trades, 0.00 R.
- Optimized: 32 trades, +0.04 R (BUY 29 at +0.03 R, SELL 3).

That is too small and too close to zero to justify any change. It is tracked separately in the forward test.

## 7. What changed in the code

- `lib/signal/multi/exits.ts` (new):
  - break-even, profit lock, trailing, early profit, retracement, invalidation and time exits;
  - one trade walker for live and backtest;
  - 1-minute execution.
- `lib/signal/multi/filters.ts` (new): the daily 50-EMA direction at the trigger (causal).
- `validate.ts`: the Asian-session block and daily alignment (`OPTIMIZATION` in `config.ts`).
- `config.ts`:
  - `GUARD_CONFIG`: 3 open, streak 6;
  - `EXISTING_ENGINE` / `EXISTING_GUARD` reproduce the engine before these changes;
  - `EXIT_PROFILES`.
- `evaluate.ts` / `book.ts`: live exit management per `EXIT_PROFILE`. The dashboard shows the managed stop, its
  phase and any "exit suggested" advice.
- Scripts and docs:
  - `scripts/backtest/optimize.mts` (development analysis);
  - `validate.mts` (untouched-period validation);
  - `data.mts`, `fetch_dukascopy.py`;
  - MT5 1-minute export.
- Unchanged:
  - the original Strict Trend engine (`lib/signal/setups/engine.ts`);
  - the production default `DECISION_ENGINE=legacy`;
  - Telegram behaviour in legacy mode.

## 8. Validation on the untouched period (HistData XAUUSD 1-minute bars, 2020-01 → 2023-07, run once)

Full tables are in [optimization-validation.md](optimization-validation.md). Entries are priced at a $0.30 spread plus
$0.17 costs, with exits on 1-minute bars.

| System | Trades | Win | PF | Net R / trade | Max DD | Avg hold | Early / managed exits |
|---|---|---|---|---|---|---|---|
| Original Strict Trend (production primary) | 653 | 26% | 0.83 | −0.14 | 118.0 R | 18.8 h | — |
| Existing multi-regime engine | 517 | 24% | 0.77 | −0.19 | 103.7 R | 12.9 h | — |
| **Optimized (a), fixed exits** | 295 | 25% | 0.88 | **−0.09** | **41.6 R** | 16.2 h | — |
| Optimized (b), quick-profit exits | 325 | **42%** | 0.84 | −0.10 | 45.7 R | **8.9 h** | 30% |

**Verdict: not validated.**
- Optimized (a) fails 6 of 7 criteria. It passes only the drawdown criterion.
- Optimized (b) passes 3: win rate, holding time and drawdown.

**What did improve.** On data neither engine was tuned on, the optimized engine lost about half as much per trade as
the existing one (−0.09 R vs −0.19 R). Its drawdown was 60% smaller, and it beat the production Strict Trend engine
(−0.14 R). The changes moved results in the right direction out of sample. On the consumed MT5 holdout (transparency
only) the direction was the same: +0.19 R vs +0.04 R.

**What did not.** None of the systems has a positive edge over 2020–2023: gold's choppy, falling 2021–22 hurt every
trend method.
- The evidence for early profit-taking held: it gave a much higher win rate (42%) and shorter holds, with no better
  net result.
- Some development-period effects reversed. The optimized engine's Asian-session trades were positive in this period,
  and the London/NY overlap was the worst.
- Range trades were positive here (+0.21 R, 39 trades), as were Mean Reversion (+0.24 R) and Asian Range (+0.27 R).
  FVG lost again (−0.53 R).

These are **observations, not tuning inputs**. They are listed in [forward-validation-plan.md](forward-validation-plan.md)
as hypotheses to be tested on forward data only.

**Production:**
- `DECISION_ENGINE` stays `legacy`;
- `EXIT_PROFILE` stays `fixed`;
- `VALIDATED_FOR_ALERTS` stays empty.

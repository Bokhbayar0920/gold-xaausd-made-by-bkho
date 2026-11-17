# Multi-regime engine

A regime-aware decision engine for XAUUSD. It trades trending, ranging, breakout and reversal markets with the strategy
suited to each, and the original Strict Trend engine is one of its modules. One explicit setting decides whether it or
the original engine makes the dashboard's headline BUY / SELL / WAIT and the Telegram trade signals.

**Current state.** The engine did **not** meet the activation criteria fixed in advance
([multi-regime-validation.md](multi-regime-validation.md)) on the broker's MT5 holdout data
([multi-regime-backtest.md](multi-regime-backtest.md)). The default therefore stays `DECISION_ENGINE=legacy`:
- the original Strict Trend engine is primary;
- the multi-regime engine runs on every refresh, can be selected on the dashboard ("Multi-Strategy"), and can be made
  primary with one environment variable.

## Switches (server environment; a change needs a redeploy)

| Variable | Values | Effect |
|---|---|---|
| `DECISION_ENGINE` | `legacy` (default), `multi` | Which engine is primary: the dashboard's default view (headline, entry/SL/TP, active setups) and which signals the background job sends to Telegram / push. Anything else = default. |
| `STRATEGY_ALERTS` | e.g. `fvg,asian-range` | Legacy mode only: also send the multi-regime engine's signals from these modules, **but only for modules listed in `config.ts VALIDATED_FOR_ALERTS`. That list is empty: no module has passed validation, so this variable currently has no effect.** Ignored in multi mode. |
| `EXIT_PROFILE` | `fixed` (default), `quick-profit`, `full` | Exit management of the engine's signals (see below). |
| `WATCHLIST_ALERTS` | `1` | Also send PRE-SIGNALS, in their own "not a trade signal" message (off by default). |
| `STRATEGIES_DISABLED` | e.g. `mean-reversion` | Switch modules off: not scanned, not shown, never signalled. |
| `MULTI_LIVE` | `1` | A label only. |

**Rollback to the original engine:** set `DECISION_ENGINE=legacy` (or delete it) and redeploy. Nothing else changes: the
legacy alert path, the Strict Trend engine and the public track record were never removed. The code default is in
`lib/signal/multi/config.ts` `ENGINE_CONFIG`.

Users can always switch the dashboard between Multi-Strategy, Strict Trend and Active / Range. Without a saved choice,
the dashboard opens on the server's primary engine. That choice only changes one user's view, never the server's
engine.

While the engine isn't primary, its view is marked **"Paper / analysis view: NOT the production signal"**, and its
setups never trigger dashboard alerts. The server also refuses them, unless a module is validated.

Signals are never turned into orders: there is no execution path.

## Pipeline (`lib/signal/multi/evaluate.ts`)

1. **Data.** MT5 bars only. On the Yahoo backup the state is `unavailable` and the verdict WAIT, and no alerts go out.
2. **Regime** per chart and per closed bar (`regime.ts`), with confidence and hysteresis.
3. **Detection.** Every enabled module scans its charts over at least 150 bars and at least 30 hours. Setups come out
   in a standard format (`types.ts StrategySetup`).
4. **Early vs confirmed.**
   - PRE-SIGNALS (`early.ts`) are listed separately and never become a BUY or SELL.
   - Confirmed setups are module triggers.
5. **Validation** (`validate.ts`):
   - prices on the right sides;
   - spread at most 15% of the risk;
   - R:R ≥ 2 after spread, and ≥ 1.5 after commission and slippage;
   - outside the news window;
   - the high-volatility filters;
   - range trades no more than 35% into the range.
6. **Duplicates.** Setups on the same chart and side within 3 bars of each other are one move, counted once.
7. **Conflicts** (`decide.ts`):
   - BUY and SELL setups are compared on timeframe, regime direction, quality tier, entry location, R:R and
     confirmations;
   - one side wins only on a strictly higher chart whose regime runs its way, or as tier A vs tier C on the same chart;
   - otherwise WAIT.
8. **Selection.** Ranked by quality tier (A/B/C, ordinal and rule-based; never a percentage or a summed score), then
   timeframe, then recency.
9. **Book and verdict** (`book.ts`). The same replay runs live and in the backtest. A selected setup becomes a signal
   only if:
   - the loss guard is clear: under 3R lost today (UTC) and fewer than 4 losses in a row (a 24-hour cooldown);
   - no opposite-side signal is open;
   - fewer than 2 signals are open.

   The headline is the best open signal, and new signals go to Telegram.

## Optimization (filters and exit management)

Details:
- [optimization-protocol.md](optimization-protocol.md): how the changes were decided and judged;
- [optimization-report.md](optimization-report.md): development-data evidence for every change;
- [optimization-validation.md](optimization-validation.md): the untouched-period result;
- [forward-validation-plan.md](forward-validation-plan.md): what is needed before promotion.

| Setting (`config.ts`) | What it does |
|---|---|
| `OPTIMIZATION.asiaTrendBlock` | No trend / breakout / continuation signal on charts ≤ 1H triggered 00:00–07:00 UTC. Range reversals are still allowed. |
| `OPTIMIZATION.dailyAlignment` | Trend / breakout / continuation signals must not go against the daily 50-EMA slope. |
| `GUARD_CONFIG` | At most 3 open signals; pause after 6 losses in a row (previously 2 and 4). **Experimental, paper-testing only:** these limits apply only to the multi-regime engine's own paper book (`book.ts`). The production Strict Trend engine, its verdict and its Telegram alerts never read them. |
| `EXISTING_ENGINE`, `EXISTING_GUARD` | The settings before the optimization, for comparisons. |
| `EXIT_PROFILES` | The exit rules for each `EXIT_PROFILE` value (below). |

Exit profiles (`exits.ts`): one trade walker runs live and in the backtest. Decisions are made at the signal chart's
bar closes; the backtest checks stops and targets on 1-minute bars and fills market exits at the next minute's open.
Profit is always net of costs.

| Profile | Rules | Development-data result |
|---|---|---|
| `fixed` (default) | The original stop and target | Best net expectancy |
| `quick-profit` | Time exit + retracement exit | ~50% winners, ~40% shorter holds, lower expectancy |
| `full` | Break-even, profit lock, trailing, early profit (≥ 0.5R net + an exhaustion sign), retracement, invalidation, time | Highest win rate, worst expectancy. Analysis only. |

## Regimes (`regime.ts`, thresholds in `config.ts REGIME_CONFIG`)

Each regime is a checklist of independent readings, so ADX alone never decides. A new regime must hold for 2 closed
bars before it takes over; high volatility applies at once. Confidence = how many of the regime's own readings agree,
plus whether it has held 3 or more bars. It is a count, not a probability.

| Regime | Rule (summary) | Strategies routed (`ROUTING`) |
|---|---|---|
| HIGH VOLATILITY | ATR ≥ 1.8× its median, or a bar ≥ 3 ATR | Strict Trend only, with stricter filters |
| REVERSAL / TRANSITION | A trend confirmed within 10 bars has its last confirmed swing broken (within 3 bars), plus 2 of 4: the 20/50 EMAs cross or squeeze, the DI flips, the 20-SMA turns, an RSI divergence. Lasts up to 8 bars unless the break fails. | Liquidity Sweep, FVG, Volatility Expansion, **new direction only** |
| TRENDING | 50-EMA slope ≥ 0.03 ATR/bar, close on its side, ADX ≥ 20 (17 to hold), structure not against it; plus 4 of 6: ADX ≥ 25, DI, 20-SMA slope, HH/HL structure, 20/50 EMA order, ADX rising | Strict Trend, FVG continuation, Sweep continuation, Volatility Expansion, **trend direction only** |
| BREAKOUT | Squeeze within 12 bars, then ATR expansion, a 20-bar range exit or a swing break | Asian Range, Volatility Expansion, FVG retest, Strict Trend Flag / Spike + High 1, in the breakout's direction |
| RANGING | ADX < 25, \|slope\| ≤ 0.05, ATR ≤ 1.15×; plus 3 of 6: ADX < 20, flat EMA, ≥ 3 crosses of the 20-SMA in 30 bars, a 30-bar channel 2.5–12 ATR wide, mixed structure, bandwidth ≤ median | Mean Reversion (band rejection with RSI / divergence, **range false breakouts**), Liquidity Sweep reversals, from the edges only |
| UNCLEAR | Anything else | Nothing (PRE-SIGNALS can still be watched) |

## Strategies

Every module is written for the long side, and shorts are the mirror image. Stops are structural plus spread plus an
ATR buffer. Targets come from the market's own structure and are never stretched to reach 2:1.

| Module | Entry | Stop / target |
|---|---|---|
| Strict Trend (unchanged `setups/engine.ts`) | The 5 book patterns | The engine's own |
| Fair Value Gap (supplementary SMC) | Retest of a 3-candle gap with HTF agreement; one signal per gap | Beyond the gap / the impulse extreme |
| Liquidity Sweep (SMC naming; Brooks failed breakouts) | Sweep of a confirmed swing / equal highs-lows, close back inside | Beyond the sweep / the nearest opposite swing |
| Asian Range Breakout (Lien) | A London / NY close beyond the Asian range (DST-aware), retests, false-break tracking | Mid-range or the bar / the measured move |
| Mean Reversion (Murphy, Brooks, Lien) | (a) a band touch at support with RSI ≤ 35 or a divergence plus a rejection bar; (b) a **false breakout**: 1–3 closes beyond the edge, not a genuine breakout, then a close back inside | Beyond the low / the opposite edge, half off at the middle |
| Volatility Expansion (Murphy, Brooks) | Squeeze, an expansion bar beyond the 20-bar extreme, follow-through | 1.5 ATR / the spike's measured move |

## PRE-SIGNALS (`early.ts`)

These are developing setups: never a BUY or SELL, shown under their own heading on the dashboard, and sent to Telegram
only with `WATCHLIST_ALERTS=1`, in their own message.

| Kind | What it watches |
|---|---|
| compression | A squeeze: bandwidth in its lowest 15% and the 20/50 EMAs together |
| range-edge / repeated-rejection | Price within 0.5 ATR of a tested range edge |
| divergence | A new swing extreme with weaker RSI |
| fvg-pending | An unfilled gap in a trend |
| asian-pending | The Asian range is set and not yet broken |
| structure-shift | An unconfirmed reversal reading |

Status:
- **early:** forming;
- **confirmed:** a module's own entry rule fired on that chart and side;
- **invalidated:** the stated level broke.

Each item states what confirms it and what cancels it.

## Telegram

| Mode | Trade signals sent |
|---|---|
| legacy | Every new Strict Trend setup, as before; plus the `STRATEGY_ALERTS` modules' signals |
| multi | The engine's new signals only; a Strict Trend one in its usual message and id, so it can't be sent twice |

Rules common to both modes:
- MT5 data only;
- triggered within 20 minutes;
- R:R ≥ 2;
- each id sent once (`alert_log`);
- Premium recipients only.

The owner's open dashboard is verified against the server's own book under the same rules.

## Backtest (`npm run backtest:mt5`)

1. Download history (read-only): `python -I scripts/backtest/fetch_mt5_history.py`.
2. Measure the broker's UTC offset per week against GC=F: `python -I scripts/backtest/measure_mt5_offsets.py`.
3. Run `npm run backtest:mt5`.

It reports:
- comparisons A–E;
- the holdout, development and walk-forward folds;
- breakdowns by side, timeframe and session;
- a spread sensitivity check.

It also writes `lib/signal/multi/performance.json`, the dashboard's out-of-sample table.

## Tests

| File | What it covers |
|---|---|
| `tests/multi-regime.test.mts` | Reversal and confidence; no look-ahead (regime, whole evaluation, guard); range false breakouts and mid-range rejection; tiers and conflicts; the book (daily loss, streak, no hedging, max open, live = backtest); PRE-SIGNALS |
| `tests/multi-engine.test.mts`, `tests/multi-detectors.test.mts` | Modules, routing, and the Strict Trend golden snapshot |
| `tests/multi-integration.test.mts` | Engine switch, Telegram routing per mode, watchlist alerts, Free redaction, owner-dispatch parsing |

## Limitations

- **Validation:** not met. The holdout profit factor was 1.07 against the 1.15 required, and only 2 of 6 walk-forward
  folds were positive. Range and breakout/reversal trades were positive but on small samples (20 and 53 holdout trades).
  FVG lost (−0.21 R per trade over 119 trades).
- **Early profit-taking** raises the win rate but lowered net expectancy on every test so far, which is why the default
  stays `fixed`.
- **Data:**
  - one broker (MOTCapital demo), three years;
  - the 1m chart isn't backtested;
  - the news calendar starts in 2026.
- **Forward test:** the engine's live signals aren't stored in a database yet. The public track record stays Strict
  Trend only. The live book is replayed from the loaded bars on every refresh.
- **Guard and caches:** the loss guard counts the engine's own signals (fixed exits), not a user's actual trades.
  Per-instance caches are in memory.

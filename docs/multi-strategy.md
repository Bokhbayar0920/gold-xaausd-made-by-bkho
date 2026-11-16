# Multi-strategy engine

A regime-aware layer next to the existing Strict Trend engine. It's in **shadow mode** by default: it shows its
regime reading, its decision and the setups of five new strategies on the dashboard ("Strategy overview"), but it
doesn't change the headline verdict and it doesn't send alerts. The Strict Trend engine
(`lib/signal/setups/engine.ts`) is unchanged and still drives the headline verdict, the setup alerts and the
public track record.

Backtest results: [multi-strategy-backtest.md](multi-strategy-backtest.md). In short, none of the new strategies has
shown a reliable edge yet, which is why they stay in shadow mode.

## Code map

| File | What it does |
|---|---|
| `lib/signal/multi/types.ts` | The standard setup object (`StrategySetup`), regimes, decision and state types |
| `lib/signal/multi/config.ts` | Every tunable: modules on/off, alerts, timeframes, regime thresholds, routing table, costs, validation, per-strategy parameters |
| `lib/signal/multi/context.ts` | Shared indicators per chart (ATR, ADX/DI, EMAs, Bollinger, RSI, confirmed swing points) |
| `lib/signal/multi/regime.ts` | Market regime detector (causal, with hysteresis) |
| `lib/signal/multi/setup.ts` | Shared module interface, entry/stop/target and cost arithmetic, outcome tracking |
| `lib/signal/multi/strict-trend.ts` | Adapter: the existing engine's setups in the standard format (the engine isn't modified) |
| `lib/signal/multi/fvg.ts` | Fair Value Gap |
| `lib/signal/multi/liquidity-sweep.ts` | Liquidity Sweep |
| `lib/signal/multi/asian-range.ts`, `sessions.ts` | Asian Range Breakout; DST-aware session clock |
| `lib/signal/multi/mean-reversion.ts` | Mean Reversion (reuses `range-engine.ts` `findRange`) |
| `lib/signal/multi/volatility-expansion.ts` | Volatility Expansion |
| `lib/signal/multi/router.ts` | Regime → strategy routing |
| `lib/signal/multi/validate.ts` | Validation of every setup |
| `lib/signal/multi/decide.ts` | Conflict resolution and the BUY / SELL / WAIT decision |
| `lib/signal/multi/evaluate.ts` | Runs everything on the current bars → `MultiState` |
| `lib/signal/multi/backtest.ts` | Trade simulation, statistics and system replay (pure) |
| `scripts/backtest/multi-backtest.mts` | `npm run backtest`: downloads history, runs comparisons A–D, writes the report |
| `lib/server/strategy-flags.ts` | Environment overrides of the module switches (server-only) |
| `lib/server/signal-service.ts` | Attaches `multi` to the signal (MT5 only) and to the background job |
| `lib/signal/redact.ts` | Free tier: decision and strategy names only (no prices, zones or confirmation text) |
| `lib/server/alert-dispatch.ts`, `lib/alerts.ts` | `dispatchStrategyAlert`, the Telegram / push message |
| `app/api/cron/setup-alerts/route.ts` | Sends new-strategy alerts for modules switched on for alerts |
| `components/dashboard/StrategyOverview.tsx` | Dashboard panel |

## Data rules

- Only closed bars. Every detector reads bars up to its trigger bar and nothing after it. Swing points are usable
  only once the bars confirming them have closed. The tests prove this by cutting the data short: setups found
  on the shorter data are identical to the ones found on the full data (`tests/multi-engine.test.mts`,
  "prefix invariance").
- MT5 is authoritative. When the signal isn't built from MT5 bars (Yahoo backup), the multi-strategy state is
  `unavailable` with the verdict WAIT, and the background job sends no new-strategy alerts.
- Time: the MT5 bridge converts broker time to UTC with the broker's current offset (`mt5_bridge/`). Sessions are
  computed in UTC with `Intl` and IANA time zones (`Europe/London`, `America/New_York`), so London / New York DST
  is handled. **Known caveat:** bars from before the broker's last DST switch are off by one hour, because the
  bridge applies today's offset to all history. This affects session attribution of old bars (Asian range), not
  live bars.

## The five new strategies

All of them are written for the long side. Shorts run the same rule on the mirror image of the chart, so the two
sides are exactly symmetric. Every setup has its entry at the trigger close plus the spread, a structural stop
(plus spread and an ATR buffer), and a target from the market's own structure. **Targets are never stretched to
reach 2:1.** A setup that doesn't pay 2:1 after the spread is rejected.

1. **Fair Value Gap** (supplementary SMC concept, not from the four books)
   - Detection: a 3-candle gap at least 0.25 ATR tall, made by a displacement candle with a body of at least 0.8 ATR.
   - Lifecycle: untouched, partially mitigated, fully mitigated, invalidated, or expired after 60 bars.
   - Trigger: price returns into the gap and the bar closes back out of it. The higher timeframe must agree.
   - One signal per gap.
   - Target: the impulse's extreme.
2. **Liquidity Sweep** (SMC naming; the mechanics are Brooks' failed breakouts and Murphy's support/resistance)
   - Levels: confirmed swing highs and lows. Swings within 0.15 ATR of each other merge into one "equal highs / lows" level.
   - Trigger: a bar pokes 0.05–1.5 ATR beyond a level and closes back inside it. Optionally, wait for a structure confirmation.
   - Each level is used once.
   - Target: the nearest opposite swing.
3. **Asian Range Breakout**
   - Range: Asian session high and low (00:00–07:00 UTC, configurable).
   - Window: breakouts are taken during London hours (08:00–16:30 London time) and New York hours (08:00–12:00 New York time).
   - Breakout: a strong-bodied close beyond the range. Also tracks the retest of the broken edge and false breakouts (a close back inside within 6 bars).
   - Filters: range width 1.5–25 ATR; no breakouts in shock volatility.
   - Target: the range height measured from the breakout level.
4. **Mean Reversion** (ranges only)
   - Setup: at the edge of a detected range, price touches the outer Bollinger Band.
   - Momentum: RSI ≤ 35 *or* a bullish divergence. Oversold alone never triggers.
   - Price action: a bar must confirm the turn.
   - Invalidated by a genuine range breakout.
   - Target: just inside the opposite edge, with a partial at the middle.
5. **Volatility Expansion**
   - Setup: a Bollinger squeeze, then an expansion bar (1.5–4 ATR, strong close, beyond the 20-bar extreme).
   - Trigger: a follow-through close. ATR alone never decides direction.
   - Shock bars over 4 ATR are rejected.
   - Stop: 1.5 ATR from the trigger.
   - Target: the spike's measured move.

The Strict Trend engine's five patterns are seen through an adapter: Flag, Spike + High 1, High 2 at EMA, False
Breakout and Perfect Order. A golden-snapshot test (`tests/fixtures/strict-golden.json`) proves that its setups,
levels, gates and verdict are byte-for-byte what they were before this work.

## Regimes and routing

The regime is computed per chart, for every closed bar (`regime.ts`). A new regime must hold for 2 bars before it
takes over. HIGH VOLATILITY is the exception: it applies at once and holds for at least 3 bars.

| Regime | When | Strategies allowed |
|---|---|---|
| TRENDING | ADX ≥ 25 (stays until it drops below 20), sloping 50-EMA, structure agrees | Strict Trend; FVG continuation; Liquidity Sweep continuation. **Only in the trend's direction.** |
| RANGING | ADX < 20, flat 50-EMA, volatility not expanding | Mean Reversion; Liquidity Sweep reversals |
| BREAKOUT / TRANSITION | Squeeze in the last 12 bars, then expansion or a 20-bar range break | Asian Range breakout / retest; Volatility Expansion; FVG retest; Strict Trend Flag and Spike + High 1 only |
| HIGH VOLATILITY | ATR ≥ 1.8× its median, or a shock bar ≥ 3 ATR | Strict Trend only, with stricter filters: spread ≤ 10% of risk, net R:R ≥ 2.5, trigger bar ≤ 2.5 ATR |
| UNCLEAR | Anything else | Nothing: WAIT |

Modules only scan their own timeframes (`MODULES[...].timeframes`). A setup is routed by the regime of **its own
chart at its trigger bar**.

## How BUY / SELL / WAIT is decided (`decide.ts`)

1. **Route.** Setups whose regime doesn't allow them are rejected, and the reason is shown.
2. **Validate.**
   - Prices are finite, on the right sides of the entry, and the risk is positive.
   - The spread is at most 15% of the risk.
   - R:R after the spread is at least 2.
   - R:R after commission and slippage is at least 1.5.
   - No trigger in the high-impact news window (30 minutes before to 15 minutes after a release).
   - The high-volatility extras apply.
3. **Same move.** Setups on the same chart and side within 3 bars of each other are one market move. The
   highest-priority strategy stands for the move, and the others become its confirmations. They are **not**
   extra votes.
4. **Choose.**
   - One side only: the best setup wins (higher timeframe, then most recent trigger, then strategy priority: Strict
     Trend > Asian Range > Volatility Expansion > FVG > Sweep > Mean Reversion).
   - BUY and SELL both valid: the higher-timeframe side wins only if it's on a strictly higher chart, that chart
     is TRENDING in its direction, and nothing on the losing side is on that chart or higher.
   - Otherwise: **WAIT**, and the conflict is shown.
5. **Support.** Other valid setups on the chosen side add their distinct confirmations. Each confirmation key is
   counted once, so the same evidence never counts twice.

Scores are never added. Confidence never comes from how many strategies agree.

## Risk management

Every setup carries management hints (`management`): break-even at 1R, partial at 1R (or at the range middle for
mean reversion), and an ATR trailing stop. The live app shows these hints but doesn't manage trades. The backtest
simulates four modes: fixed, break-even, partial and trail. Costs come from `config.ts COSTS`: the spread is inside
the entry, and commission ($0.07/oz) and slippage ($0.10/oz) are deducted per trade.

Not implemented live: account-level daily-loss and consecutive-loss limits. The backtest reports drawdown and
losing streaks, but nothing stops the live app from showing a signal after N losses.

## Enabling and disabling

All switches are server-side. Changing an environment variable needs a redeploy or restart.

| What | How |
|---|---|
| Switch a strategy off completely (not scanned, not shown) | `STRATEGIES_DISABLED=fvg,mean-reversion` (or `enabled: false` in `config.ts MODULES`) |
| Send a strategy's validated setups as Telegram / push alerts (Premium) | `STRATEGY_ALERTS=fvg,asian-range` (or `alerts: true`). Same gates as Strict Trend alerts: MT5 data only, fresh, R:R ≥ 2, dedupe. |
| Label the panel "Live" instead of "Shadow mode" | `MULTI_LIVE=1`. This is a label only: the headline verdict stays the Strict Trend engine's. |
| Change thresholds | `lib/signal/multi/config.ts`, then run `npm test` and `npm run backtest`, and judge the **out-of-sample** columns |

Strategy ids: `fvg`, `liquidity-sweep`, `asian-range`, `mean-reversion`, `volatility-expansion`. `strict-trend` in
`STRATEGY_ALERTS` is ignored, because Strict Trend alerts go through their existing path, unchanged.

**Recommendation:** keep `STRATEGY_ALERTS` empty until a strategy has a positive out-of-sample backtest **and**
several weeks of forward results on MT5 data.

## Tests

`npm test` runs these files:
- `multi-detectors.test.mts`: each detector on hand-built charts, including mirror symmetry and no repeats.
- `multi-engine.test.mts`: prefix invariance, regimes, routing, validation, conflicts and the Strict Trend golden regression.
- `multi-integration.test.mts`: Free redaction, the Telegram message, the flags and the cron gating.
- `multi-backtest.test.mts`: the simulator's arithmetic.

## Limitations

- Shadow mode by default. No forward (live) record of the new strategies is stored yet: the setup recorder and the
  public track record are Strict-Trend-only.
- The backtest uses COMEX gold futures from Yahoo, not the broker's spot feed:
  - 5m/15m/30m cover only about 60 days, 1H about 2 years, and 1D 10 years;
  - there is no 1m data;
  - the news calendar starts in 2026, so older triggers aren't news-filtered.
- Routed samples are small: roughly 40% of bars are UNCLEAR, so most setups are routed out.
- The dashboard's owner dispatch and the trade recorder handle Strict Trend setups only.
- The per-instance caches are in memory: serverless instances don't share them.

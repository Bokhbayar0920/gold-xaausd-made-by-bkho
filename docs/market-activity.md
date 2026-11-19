# Market Activity panel (supplementary, informational)

The panel shows **observable market activity** on closed 5-minute and 15-minute MT5 bars, with each event's levels,
status and measured reliability.

It is **not** a signal source:
- no BUY / SELL and no directional bias is shown;
- nothing is sent to Telegram or push;
- the production verdict (Strict Trend, `DECISION_ENGINE=legacy`), the track record and the multi-regime engine are
  untouched.

**Why it exists.** The 72-hour replay ([market-movement-report.md](market-movement-report.md)) found that these events
are easy to detect, but none of them predicted direction better than chance (38–52% against a 50% baseline).

## Code

| File | What it does |
|---|---|
| `lib/signal/activity/detect.ts` | Detectors, statuses, noise control and statistics (pure, causal) |
| `lib/signal/activity/reading.ts` | The reliability reading (a significance test against 50%) |
| `lib/signal/activity/watchlist-guard.ts` | The stale PRE-SIGNAL fix (see below) |
| `lib/signal/activity/types.ts` | Shapes, including the Free view |
| `lib/server/signal-service.ts` | Attaches `activity` to the signal (MT5 data only) and applies the watchlist guard |
| `lib/signal/redact.ts` `toPreviewActivity` | Free view: kinds, times and statuses only; no price levels, texts or internal lean |
| `components/dashboard/MarketActivity.tsx` | The panel |
| `tests/market-activity.test.mts` | Tests |

**Isolation.** Nothing in `lib/signal/multi/` or `lib/signal/setups/` changed. A test checks that the frozen engine
fingerprint is still **`aaf38eb2b23a7cf9`**, so the forward test that started 2026-11-18 is unaffected. Another test
checks that no alert path uses this module.

## Events

| Event | Detected when (closed bar) | Status | Invalidated when |
|---|---|---|---|
| Liquidity sweep | The bar trades ≥ 0.1 ATR beyond the prior 12-bar high / low and closes back inside | Confirmed if it closes in the outer 40% away from the level; otherwise developing until the next bar closes beyond it | A trade beyond the sweep extreme |
| Rejection | The bar reaches within 0.25 ATR of the prior 12-bar high / low without sweeping it, with a wick ≥ 60% of a range ≥ 0.6 ATR | Confirmed | A trade 0.1 ATR beyond the level |
| Momentum shift | The 9-EMA crosses the 21-EMA with RSI(14) on that side of 50 | Developing; confirmed after 2 more closes | The EMAs cross back, or a trade beyond the prior 12-bar extreme on the other side |
| Range-edge interaction | A 36-bar channel 2–6 ATR wide, and the bar reaches within 0.25 ATR of an edge | Developing; confirmed when a close within 3 bars is ≥ 0.5 ATR back inside | A trade 0.2 ATR beyond the edge |
| Volatility expansion | A bar ≥ 1.8 × ATR, closing in its outer 25%, beyond the prior 12-bar range | Confirmed | A trade beyond the bar's other end |

Status rules:
- An event **expires** after 12 bars of its chart.
- It is **invalidated immediately** when a later closed bar, or the live broker price, crosses its invalidation level.
- Developing and confirmed events are listed first. Invalidated and expired ones are folded under "Recently
  resolved".

## Noise control

- **Cooldown:** one event per kind, chart and side of the market within 3 bars.
- **Merging:** an event of the same kind within 0.3 ATR of an earlier event's level, within 12 bars, is merged into
  it ("+n similar merged").
- **Two-way / choppy:** opposite events alternating within 6 bars collapse into a single state showing the price span.

## Reliability statistics

For every event type and chart, measured continuously over the bars the server has loaded (about 5 days of 5m bars and
10 days of 15m bars):
- **Followed through first:** how often price moved $5 in the direction of the reaction before $5 the other way, on
  5-minute bars, within 4 hours. A bar touching both counts against. Only events whose window is complete are counted.
- **Random:** always 50%.
- **Net after costs:** that symmetric $5 test after $0.47 per event (spread + commission + slippage). It is a
  measurement, not a trading strategy.
- **Reading:**
  - "Too few to judge" under 30 events;
  - otherwise "above" / "below random" only when the hit rate is more than 1.96 standard errors from 50% (about 95%
    confidence);
  - else "Not distinguishable from random".
- At implementation (2026-11-19) every type read "Not distinguishable from random" or "Too few to judge". The best
  were 15m range-edge (63% of 32) and 15m rejection (70% of 20), both within chance at those sample sizes.

## Stale PRE-SIGNAL fix

A watchlist item from the multi-regime engine is resolved on its own chart's closed bars. A 15m item could therefore
still read "early" after price had crossed its cancel level on faster data (example E in the replay report).

`guardWatchlist` now marks such an item **invalidated** as soon as either of these crosses its invalidation level:
- a 5-minute bar that closed after the item formed;
- the live price.

It is applied on the server to the multi state that the dashboard and the background job receive. Because it runs
outside the engine, the engine code and its forward-test fingerprint are unchanged.

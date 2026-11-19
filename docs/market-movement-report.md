# Market movement visibility: last 72 hours (report only, nothing implemented)

**Data and window**
- Broker MT5 XAUUSD history from the local terminal (read-only), corrected to UTC (broker clock UTC+3, confirmed by the
  live tick).
- Window: **2026-11-16 00:55 → 2026-11-19 00:55 UTC**.

**Method** (analysis scripts in `tests/tmp/`, not part of the app):
- **Production replay.** What the production analyzer showed was replayed every 5 minutes, using only the bars that
  existed then, with the same bar counts the live server loads. "Shown" means the Strict Trend headline for the
  default day mode, plus whatever was running in any mode.
- **Real movements.** Marked afterwards on 5-minute bars, as every swing of **$10 or more** (a $10-reversal zigzag).
  These labels use hindsight and are used **only to score** detections, never to make them.
- **Detectors.** All causal: each reads only candles closed at its detection time.
  - Every module's own triggers (Strict Trend, FVG, Liquidity Sweep, Asian Range, Mean Reversion, Volatility
    Expansion), including ones the routing rejects.
  - The paper engine's PRE-SIGNAL watchlist, replayed every 15 minutes.
  - Five prototype micro-detectors on 5-minute bars (defined in §5).
- **Scoring.** Hindsight, for this report only. After each detection, on 1-minute bars: does price move **$5 (or $10)
  in the detected direction before it moves the same amount against**? A minute touching both counts against. Random
  entries score about **50%**: 814 wins vs 818 losses when tested every 5 minutes in both directions over the same
  window.
- **Costs.** $0.30 spread plus $0.17 commission and slippage = **$0.47 per round trip**.

## 1. Bottom line

1. **The analyzer is NEUTRAL most of the time, by design.**
   - The headline was NEUTRAL **81%** of the 72 hours; with nothing running in any mode, **79%**.
   - It showed only four setups, all **SELL** (15m flag, 15m high-2 at EMA, 15m perfect order, 30m perfect order),
     while gold fell from about 3,890 to about 3,720.
2. **The market moved a lot while it was NEUTRAL.**
   - There were **120 swings of $10 or more** in 72 hours, about one every 35 minutes. Most lasted 5–40 minutes.
   - **104** of them happened entirely while production showed NEUTRAL: $1,876 of back-and-forth swing.
3. **Detecting that "something is happening" is easy.**
   - 92 of the 120 movements had a detector firing in the movement's direction within 10 minutes of its start, and
     101 had at least one same-direction detection at some point.
4. **Calling the direction early isn't.**
   - Detections fire about **3.5 times an hour**, and **51** of the 120 movements also had a detection pointing the
     *opposite* way during the move.
   - Short-horizon direction hit rates are **38–52%** for every detector type, the existing modules included. Random is
     50%.
   - The 92 "early detections" above are only visible as right **after** the fact. At the time they looked the same as
     the wrong ones.
5. **Costs are not the obstacle.**
   - The detectors' natural invalidation distances are $3–12, so the $0.47 round trip is 4–13% of the risk, and the
     $10+ movements are far larger than costs.
   - The obstacle is direction: none of these detectors separates the continuing moves from the reversing ones better
     than chance over these 3 days.

So a supplementary layer can make the analyzer much more **informative**: what is happening now, where the levels and
invalidations are, whether something is developing. On this evidence it should **not** present these events as
directional predictions or trades.

## 2. Detector reliability (last 72 hours, hindsight scoring)

| Detector (causal) | Detections | While production NEUTRAL | $5 race: with / against | $10 race: with / against |
|---|---|---|---|---|
| Micro: sweep + rejection (5m) | 56 | 46 | 29 / 27 (52%) | 24 / 30 (44%) |
| Micro: momentum shift (5m 9/21 EMA cross with RSI) | 42 | 34 | 19 / 23 (45%) | 21 / 21 (50%) |
| Module: Liquidity Sweep | 32 | 28 | 12 / 20 (38%) | 14 / 18 (44%) |
| Module: FVG | 29 | 25 | 14 / 15 (48%) | 19 / 10 (66%) |
| Micro: range-edge rejection (5m) | 20 | 14 | 9 / 11 (45%) | 7 / 12 (37%) |
| Micro: volatility-expansion bar (5m) | 15 | 12 | 6 / 9 (40%) | 7 / 8 (47%) |
| PRE-SIGNAL: divergence | 13 | 10 | 8 / 5 (62%) | 8 / 5 (62%) |
| Module: Volatility Expansion | 10 | 9 | 5 / 5 (50%) | 4 / 6 (40%) |
| PRE-SIGNAL: FVG pending | 10 | 7 | 4 / 6 (40%) | 5 / 5 (50%) |
| Module: Strict Trend (production) | 8 | 3 | 3 / 5 (38%) | 4 / 4 (50%) |
| PRE-SIGNAL: range edge | 8 | 8 | 8 / 0 (100%) | 5 / 3 (63%) |
| PRE-SIGNAL: repeated rejection | 4 | 4 | 0 / 4 (0%) | 2 / 2 (50%) |
| Module: Asian Range | 3 | 3 | 1 / 2 | 1 / 2 |
| Module: Mean Reversion | 3 | 1 | 1 / 2 | 1 / 2 |
| PRE-SIGNAL: structure shift | 2 | 1 | 1 / 1 | 1 / 1 |

The only rows above 60% have very small samples. "PRE-SIGNAL range edge" is 8 of 8 at $5, but only 5 of 8 at $10,
and three days of one strongly falling, volatile market can't establish an edge.

## 3. Real examples, with what was knowable at the time

Each entry gives the direction, the detection time (the bar close, UTC), the timeframe, the levels, why it was
detected, its status, whether it was meaningful after costs, and what invalidates it. The "afterwards" lines are
hindsight, included only to show what happened next.

### Detections that worked

**A. 2026-11-17 15:20 · BUY bias · 5m · micro sweep + rejection (confirmed bar pattern)**
- Price 3,858.16. The bar swept the prior 1-hour low (3,855.80) by $0.87 and closed back above it.
- Invalidation: a trade below the sweep low, 3,854.93, a risk of $3.23. Costs are 15% of that risk.
- Production: NEUTRAL.
- Afterwards: up $32.76 within the hour, against $1.36 adverse. Part of the $36 swing from 3,854.93 to 3,890.92
  (15:15 → 15:40).

**B. 2026-11-18 00:30 · SELL bias · 15m · Volatility Expansion module (breakout regime)**
- Price 3,830.33. An expansion bar after a squeeze, then a follow-through close below the 20-bar low.
- Invalidation: 3,841.81 (risk $11.48). R:R to its measured-move target was 1.55, so the production rules reject it
  (under the 2:1 floor).
- Production: NEUTRAL.
- Afterwards: down $21.95, against $1.27 adverse.

**C. 2026-11-18 09:45 · SELL bias · 5m · sweep + rejection at a range high (two detectors agreeing)**
- Price 3,782.37. The 3-hour range was 3,757.39–3,783.85; the bar swept the 1-hour high by $2.74 and closed back
  below.
- Invalidation: 3,786.59 to 3,787.62 (risk $4.2–5.3).
- Production: NEUTRAL. Strict Trend's SELL came 30 minutes later, at 10:15.
- Afterwards: down $14.75, against $1.77 adverse.

### Detections that didn't

**D. 2026-11-17 13:25 · BUY bias · 5m · sweep + rejection and the Liquidity Sweep module, together**
- Price 3,855.14–3,855.44. The 1-hour low 3,853.80 was swept and price closed back above.
- Invalidation: 3,852.3 to 3,852.96.
- Production: NEUTRAL.
- Afterwards: the stop zone was hit; price went **$18 lower first** (the 3,836.88 low at 13:40), then rallied.
- Two detectors agreeing did not make it right.

**E. 2026-11-17 13:40 · three detectors disagreeing on the same bar**
- Asian Range breakout **SELL** at 3,838.67 (stop 3,853.17).
- A volatility-expansion **SELL** bar at 3,838.97.
- A PRE-SIGNAL "range-edge **BUY**" still listed.
- Afterwards: price reversed up $25 in 20 minutes, and both SELLs lost.
- The range-edge BUY was **stale**: price had already closed beyond its own cancel level (3,849.05) when it was listed.
  That is a defect in the watchlist (§6).

**F. 2026-11-18 05:25 → 08:10 · the biggest move (DOWN $39.56, from 3,797.74 to 3,758.18)**
- A 5m sweep + rejection **SELL** at 05:25 (price 3,791.68, invalidation 3,794.72) was right: down $15.57 within the
  hour.
- But **7 opposite-direction detections** fired during the same move.
- Anyone following every event would have been flipped repeatedly.

### Movements with no detection at all

- **2026-11-17 13:35 → 13:40, DOWN $15.51 in 5 minutes.** Too fast for any closed-bar detector.
- **2026-11-18 12:55 → 13:05, UP $22.35 in 10 minutes.** A spike right after a news-like drop. The first detections
  came after it.

## 4. Could these moves have been detected earlier?

- **For many, yes, in the narrow sense.** A causal detector fired in the right direction within 10 minutes of the
  start of 92 of the 120 movements.
- **But not usefully, from information available at the time.**
  - The same detectors fired in the wrong direction about as often (§2 race results).
  - In 51 movements they fired both ways.
  - At detection time there was no observable feature on these three days that distinguished the right ones.
- **What *was* reliably knowable in advance:**
  - **the regime context:** 1H was TRENDING 64% of the window, mostly down;
  - **where liquidity sat:** the prior 1-hour highs and lows, the range edges and the Asian range;
  - **when volatility was expanding.**
- That is valuable context. It isn't a directional forecast.

## 5. Prototype micro-detectors used (all causal, on closed 5m bars)

| Detector | Rule | Invalidation | Status |
|---|---|---|---|
| Micro momentum shift | 9-EMA crosses the 21-EMA with RSI on that side of 50 | The 1-hour extreme on the other side | Developing |
| Micro sweep + rejection | The bar trades ≥ 0.1 ATR beyond the prior 12-bar high / low and closes back inside, in the outer 40% of its range | The sweep extreme | Confirmed bar pattern |
| Micro volatility expansion | Bar range ≥ 1.8 × ATR, closing in its outer 25%, beyond the 12-bar range | The bar's other end | Confirmed bar pattern |
| Micro range edge | The 3-hour range is ≤ 6 ATR wide; a rejection candle at an edge | 0.2 ATR beyond the edge | Developing |
| (existing) modules and PRE-SIGNALS | As documented in `docs/multi-strategy.md` | Their own | Confirmed / developing |

## 6. Problems found

1. **Stale PRE-SIGNALS.** A watchlist item can be listed after price has already crossed its own invalidation level
   (example E). It should be marked "invalidated" at the moment it is computed.
2. **Over-firing.** At 3.5 events an hour, an unfiltered event feed would be noise. Events need de-duplication by
   level and a cooldown.
3. **Regime dependence.** These three days were one strongly falling, high-volatility market. Every number here can
   change in a different market.

## 7. Recommendation, if you decide to implement

A separate **"Market activity" panel**, informational only, beside the production verdict, with no change to it.

- **What it shows:** each event's type, bias (labelled as a *bias*, not BUY / SELL), timeframe, detection time, key
  levels, why it was detected, developing / confirmed / invalidated status, a cost check (risk distance vs the $0.47
  round trip), and what invalidates it.
- **A live reliability figure for every event type,** recomputed continuously, for example: "*sweep + rejection: 52%
  of the last 56 went $5 the right way first (random ≈ 50%)*". Users can then see how much each event type is worth.
- **De-duplication and cooldown:** one event per level and timeframe; consecutive opposite events collapse into
  "two-way / choppy".
- **The stale-watchlist fix** from §6.
- **What it must not do:**
  - no Telegram alerts;
  - no effect on BUY / SELL / WAIT, the track record or the Strict Trend engine;
  - no change to `lib/signal/multi/` or `lib/signal/setups/` (the forward-test freeze, fingerprint
    `aaf38eb2b23a7cf9`, stays intact). The new layer would live in its own folder.

**Open decision:** whether the event bias should be shown at all, given chance-level direction reliability, or only
the "what's happening and where" part.

## 8. Decision and implementation (2026-11-19)

**Decision.** Build a separate Market Activity panel that shows what is happening and where, without directional
biases.

**Implemented** as described in [market-activity.md](market-activity.md):
- observations with detection price, reference level, invalidation level and timeframe;
- developing / confirmed / invalidated / expired statuses;
- cooldown, level merging and a two-way / choppy state;
- live reliability against the 50% baseline, with a significance test and net results after costs;
- the stale PRE-SIGNAL fix from §6.

**Not changed:**
- the production verdict, Strict Trend and the multi-regime strategy logic;
- the frozen forward-test engine (fingerprint `aaf38eb2b23a7cf9`);
- Telegram.

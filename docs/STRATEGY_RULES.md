# Live setup engine: rules and sources

Code: [lib/signal/live/](../lib/signal/live/) (`engine.ts`, `rules.ts`, `lock.ts`). Tests: `tests/live-engine.test.mts`, `tests/live-data-source.test.mts`.
Sources: the notes in the `Trading Knowledge` vault (book notes and concept notes). Labels follow the vault: these are the authors' **opinions**, turned into fixed numbers by the developer. **None of these rules has been validated by out-of-sample testing on XAUUSD.**

## Why the old engine rarely fired

The old Strict Trend engine is `lib/signal/setups/engine.ts`. It is frozen by hash for the offline research and is unchanged.

Every closed bar had to pass a long conjunction of gates:
- trade-chart ADX > 22;
- higher-chart ADX > 25 *and rising over 3 bars*;
- DI aligned with the trade;
- higher-chart close on the trade's side of its 20 EMA;
- trigger close ≤ 2 ATR from the 20 EMA;
- outside news windows and Asian hours;
- one of three narrow patterns (flag, Lien false breakout, a 5-SMA perfect order);
- spread ≤ 15% of risk;
- RR ≥ 2.

Two of these gates work against each other or against the scalp charts:
1. **A rising ADX rules out pullbacks.** ADX usually falls while a trend corrects, which is exactly when a pullback entry forms. So "ADX > 25 and rising" on the higher chart, plus ADX > 22 on the trading chart, mostly rejected continuation entries.
2. **The spread-share gate shuts the scalp charts.** A $0.30 spread at ≤ 15% of risk needs a stop of at least $2.00. That is often several 1m/5m ATRs, so 1m/5m setups rarely qualify. Phase 05 found a minimum risk of $2.00 in every evaluated group, which is consistent with this.

## Rules implemented

| Rule | Implementation | Source (vault) |
|---|---|---|
| Trend by structure and averages | Bias chart trends when 20 EMA beyond 50 EMA, close beyond 50 EMA, swing structure (2-bar pivots) not opposed | Murphy ch. 4 (higher peaks/troughs, pdf pp. 62–67); ch. 9 (MAs work in trends, poorly in chop, pdf p. 203) |
| Trend vs range filter | Bias chart ADX(14) ≥ 20, else WAIT; ≥ 25 scores higher | Lien ch. 8, Table 8.2 (ADX < 20 weak/range, > 25 strong) |
| Multi-timeframe | Bias chart: 1m→15m, 5m/15m→1H, 30m/1H→4H, 4H→1D, 1D→1W, 1W→itself | Murphy ch. 4 (trend degrees nest) |
| Trend pullback | 30–70% retracement of the impulse that tested the 20 EMA, then a bullish close above the prior bar's high and the EMA | Murphy ch. 4 (corrections retrace 1/3–2/3, pdf pp. 94–96) |
| Compression breakout | 10-bar box ≤ 2.5 ATR, close beyond it in the bias direction | Lien ch. 10, p. 192 (short-term *implied* volatility below long-term suggests a breakout; opinion, two charts). The box is a realized-volatility proxy; Murphy describes Bollinger Bands (ch. 9, pdf p. 199) |
| Liquidity sweep | Wick through the 25-bar low, first close back above it | Lien false-breakout shape (Phase 05, Lien ch. 9); Harris/Murphy on orders clustering at obvious levels (pdf pp. 30–31; ch. 4, pp. 74–75). The vault notes do **not** cover stop-order mechanics (Harris file stops at §4.2), so this is an adaptation |
| Stop placement | Stop beyond the structure by max(0.1 ATR of the trading chart, 20% of the average day range) plus the spread. Day range = ATR(14) of the 1D chart at the trigger bar (closed days only, so locked levels never drift). Under 15 closed days: WAIT | Donnelly ch. 12 "Where to Put Your Stop Loss" (technical level + about 20% of a day's range; 'too much noise to trade profitably using super-tight stops') and ch. 6 (the obvious level is where the herd leaves its stops: 'give it some room'); Lien pp. 106-107 (place the stop where you would no longer want to be in the trade) and pp. 115-116 (stops cluster just beyond round numbers; large banks 'gun stops'). The 20% is Donnelly's opinion, not tested on XAUUSD |
| Cooling-off | After a stopped-out setup (or a close beyond its structure), no same-side trigger on that chart for 4 hours (at least one bar). A target hit does not cool off. A bar that touches both stop and target counts as stopped | Donnelly ch. 12 ("Stop Losses"): re-enter only after a 4-hour cooling-off period |
| Costs and liquidity | Spread ≤ 20% of risk and ≤ 0.5 ATR, else WAIT | Harris (transaction costs, spreads as the price of liquidity) |
| Sessions and news | ≤ 15m: no trigger 00:00–07:00 UTC; ≤ 1H: none 30 min before to 15 min after CPI, FOMC, NFP | Lien ch. 5 (session activity) and ch. 4 (data days). The vault notes that its session data are FX, not gold |
| Risk | Stop as above, 0.5-4 ATR from the fill (so the 1m-15m charts mostly stay flat: their stop would be wider than 4 ATR); target max(2R, structure objective); RR >= 2 always | Non-negotiable app constraint; Murphy (measured "minimum objectives") |
| Few rules | 3 setups × ≤ 3 conditions, numbers fixed before any test | Davey (30–100 trades per rule, ch. 11 p. 94); Aronson (data-mining bias, ch. 6) |

**Locking.** Triggers use closed bars only, so the forming bar never repaints. Each setup id is `tf:type:side:barTime`. `SetupLock` keeps the first levels for an id until the stop or target is touched, or a close beyond the invalidation level. One setup per chart at a time.

**Why signals were stopping out (and what changed). Measured afterwards: this did NOT lower the stop-out rate (see Evidence status).** The stop used to sit 0.1 ATR past the obvious swing level, which is where other traders' stops sit, and a stopped-out setup could re-trigger on the next bar in the same chop. Now the stop is wider (day-range buffer) and a stopped-out side cools off for 4 hours. Consequences: fewer signals; the 1m-15m charts mostly show WAIT ("stop wider than 4 ATR once the day-range buffer is added"); the target (>= 2R) is also farther. **This is untested**: no backtest or out-of-sample evaluation was run, so a lower stop-out rate is a hypothesis taken from the books. Of the nine books only Donnelly, Lien, Murphy and Harris give stop/entry guidance; Aronson and Davey set the evidence standard; Hyndman/Athanasopoulos, Shiller and Douglas add no stop or entry rule here. Lien's move-to-breakeven / trailing advice is NOT implemented because it would change a locked level.

**Not implemented:**
- **VWAP:** the candles carry no volume.
- **Volume confirmation (Murphy):** also needs volume.
- **Fundamentals:** shown as context only.

**Confidence** is a fixed-point checklist (higher-chart strength and structure, execution-chart trend, RR, London/NY overlap). It is **not** a probability of winning.

## On-demand scan (lib/signal/live/scanner.ts)

The dashboard's "Scan Trade Setup" runs the same rules over all eight charts and returns one answer. ENTER_NOW is only ever an engine-locked setup (R:R >= 2) that price has left by at most 0.25R. UPCOMING_SETUP needs the same higher-chart bias and a forming zone (30-70% pullback that tested the 20 EMA, 10-bar box <= 2.5 ATR, or the 25-bar swing low swept / within 1 ATR); its levels are projected with the engine's pricing, assuming the trigger close lands on the trigger price (a not-yet-swept level assumes a 0.5 ATR sweep), and lock only on the trigger close. NO_TRADE otherwise, with the reason and the 20-bar 1H / 4H highs and lows to watch. The scanner adds no new rule numbers to the engine and is equally untested for edge.

## Chart analysis overlay ("Why this decision")

Display only; it adds no rule, number or level. For a locked BUY/SELL the engine attaches `explain` (lib/signal/live/explain.ts): the detector's own geometry (impulse and pullback leg, compression box edges, swept level and extreme), the 20 / 50 EMA, the bias chart's last two swing highs and lows (tagged HH / LH / HL / LL, the same 2-bar pivot rule as the bias check), the trigger bar and the bias chart's ADX series. The dashboard draws exactly these (components/dashboard/analysis-overlay.ts) and words them step by step (SetupWhy.tsx). Premium only: toPreview whitelists fields, so Free never receives it. RSI, MACD, Fibonacci, volume, order flow, sentiment and other markets are not engine inputs and are not drawn as reasons.

## Evidence status

Measured 2026-12-08 (docs/research/live-rules-evaluation.md; offline, demo-feed, development period only): the live rules show **no edge**. As SL/TP bracket orders on 1H/4H/1D, 2010-2024, win rate was 31-33% at R:R >= 2 (break-even 33%), mean R about 0 with bounds including 0, and the detectors did not beat random bias-aligned entries. The 20%-of-day-range stop buffer and the 4-hour cooling-off did not reduce stop-outs (67-69% either way); a stop-out share near two thirds is what a 2R target with no entry edge produces. Costs make it negative (spread 0.60). The old text below is kept for the evidence standard.

The vault's evidence standard is Aronson's and Davey's: past success is necessary but not sufficient, and only out-of-sample testing counts. By that standard, more signals are not evidence of edge. The project's own simulations (Phase 03/05) found negative expectancy for the old engine's setups. This engine has not been simulated at all. Treat every BUY/SELL as an untested hypothesis until a predeclared, out-of-sample evaluation exists.

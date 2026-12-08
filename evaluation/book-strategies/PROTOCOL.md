# Book strategies: one-by-one evaluation (predeclared protocol)

Written 2026-12-08 BEFORE any of these strategies was run. The user authorized this backtest in the message "strategy tus bureer ni backtest hii" (backtest each strategy separately). Offline simulation on MT5 demo-feed bid candles: not verified trading performance, not a live signal.

## Question

The previous engine was built from the `Trading Knowledge` vault notes and its three detectors were not better than random bias-aligned entries (docs/research/live-rules-evaluation.md). Do any strategies that the nine PDFs state as complete trade recipes show a measurable edge on XAUUSD when each is tested alone, exactly as written, with a fixed bracket (RR = 2)?

## Strategy inventory (read from `pdf books/`, not from the notes)

Tested (six, fixed before running; each is ONE version, no tuning):

| ID | Source | Rule as implemented (long; a short is the mirrored series) |
|---|---|---|
| L1 inside-bar breakout | Lien ch. 9 "Inside Day Breakout Play" (pp. 125-126) | Two or more consecutive inside bars (high <= prior high and low >= prior low). Trigger: first bar that closes above the last inside bar's high + 0.1 ATR. Stop: that inside bar's low - 0.1 ATR. |
| L2 failed-breakout | Lien ch. 9 "Filtering False Breakouts" (pp. 132-133) | A 20-bar high, then within 3 bars a 2-bar low, then a close above the 20-bar high within 3 bars of that low. Stop: the 2-bar low - 0.1 ATR. |
| L3 perfect order | Lien ch. 9 "Perfect Order" (pp. 138-140) | SMA 10 > 20 > 50 > 100 > 200 and ADX(14) > 20 and rising. Entry at the close of the 5th bar after the stack first formed, if it still holds. Stop: the low of the formation bar. |
| L4 momentum 20-100 | Lien ch. 9 "Momentum Strategy" (pp. 150-152) | First close above both EMA20 and SMA100 by 0.1 ATR, with the MACD(12,26,9) histogram turned positive within the last 5 bars. Stop: the low of that bar. |
| D1 slingshot | Donnelly ch. 7 "Slingshot Reversal" | A bar breaks the prior 20-bar low; within 3 bars a close back above that level by 0.10% (Donnelly's 10 basis points). Stop: the new extreme - 0.10%. |
| M1 double bottom | Murphy ch. 5 "Double Tops and Bottoms"; Donnelly ch. 7 #6 | Two 2-bar pivot lows within 0.5 ATR of each other, 5-40 bars apart, the middle peak at least 2 ATR above them. Trigger: first close above the middle peak (Murphy: the pattern is complete on a closing break of B). Stop: the lower of the two bottoms - 0.1 ATR. |

Proxies the books leave open (declared once, not tuned): the "level everyone watches" is the 20-bar extreme (Lien's own 20-day rule); the "10 pips" margins are 0.1 ATR of the trading chart (FX pip distances do not carry over to gold); the double-bottom tolerance 0.5 ATR, spacing 5-40 bars and height 2 ATR have no number in Murphy.

Common to all six (the product's rules, so a passing strategy can go into the engine unchanged):
- Closed-bar signals; fill = close + spread; target = fill + 2 x risk (Lien and Donnelly name "double the risk"; this is the app's RR >= 2 floor). The books' half-exits, breakeven moves, trailing stops and stop-and-reverse are NOT used: they would break fixed levels.
- Risk must be 0.5-4 ATR; spread <= 20% of the risk and <= 0.5 ATR; 1H signals are skipped in the news windows (the engine's `timeBlocked`).
- A bar touching both stop and target counts as the stop; a gap through the stop fills at the open; one trade at a time per chart and strategy; a trade open at the end of the data is dropped.
- Both sides, no higher-chart bias gate (each recipe is judged alone).
- Charts 1H, 4H, 1D, pooled per strategy (the pooled sample is the hypothesis; chart breakdowns are descriptive). Spread 0.30; sensitivity 0.60.

Not tested, with the reason (nothing invented to fill the gap):
- Lien "Fading the double zeros", "Waiting for the real deal", "Fader": need 10-15 minute data and an FX "figure" or a GBP/USD session range that has no gold equivalent in the text; the Fader's printed entry (long above the prior day's HIGH) contradicts the idea of a failed break.
- Lien "Channel strategy", news strategies: discretionary (trendline drawing) or need consensus data.
- Lien "High-probability turn" (7 consecutive days): the 30-pip stop has no gold equivalent; a few occurrences on 1D.
- Donnelly deviation (needs a 1% band tuned to USDCAD), hammer/shooting star (no numeric definition in Donnelly or Murphy), volume spike (no volume in the candles), Sunday gaps (spot gold has no comparable Sunday gap series here), triangles (no mechanical rule).
- Murphy moving-average crossovers, oscillators, Fibonacci: stop-and-reverse or discretionary with no stop rule.
- Davey: development process (walk-forward, incubation) used here. Aronson: the evidence standard used here. Hyndman/Athanasopoulos: forecasting methods give no trade rule (at most a baseline). Shiller: valuation and bubbles, no intraday rule. Douglas (`Mark_Dagrous.pdf`, "Trading in the Zone"): psychology, no rule. Harris: costs and order mechanics, used in the spread gate.

## Data and segments

Same as evaluation/live-rules: `research/data/raw` development history only (bars closed at or before the sealed-reserve cut, 2024-05-12); the reserve is never read.
- S1 2010-2016, S2 2017-2020: run for all six strategies.
- S3 2021 to the cut: run ONLY for a strategy that passes the development gate below.
- The 2010-2024 history was already used once for the old engine (including S3 in the A0/B0 reference runs), so S3 is not untouched for the data as such; it was never used to choose among THESE strategies.

## Decision rules (fixed now)

Six strategies are six hypotheses: Bonferroni alpha = 0.05 / 6.
1. Development gate (S1 + S2 pooled, per strategy): n >= 100, mean R > 0, and the one-sided lower bound of the mean R at alpha = 0.05/6 from a month-clustered bootstrap (10,000 resamples, seed fixed) > 0.
2. Matched random-entry null, reported for every strategy (not a gate): for each trade, a random bar on the same chart and side with the same stop distance in ATR and the same 2R bracket, 500 replicates; p = share of replicates with a mean R >= the strategy's.
3. Confirmation (S3, only for gate passers): n >= 50, mean R > 0 and lower 95% bound > 0.
4. Only a strategy that passes 1 and 3 may go into the live engine. Anything else is reported as "no demonstrated edge" and is not shipped as a signal source.
5. The book-exit diagnostic for L3 (exit when the stack breaks, next open, no target) is reported for information only: it is not RR >= 2 and cannot be a signal.
6. No parameter, strategy or segment is added after seeing results. Any later search on this history is data mining.

## Amendment 1 (written 2026-12-08 after the development results, BEFORE S3 was run for this variant)

Result of the main protocol: none of the six strategies passed the development gate (docs/research/book-strategies-evaluation.md). The one positive number was the information-only diagnostic "L3 with Lien's own exit" (no target; leave at the next open once SMA 10>20>50>100>200 no longer holds; stop = the formation bar's low): development n = 390, mean R +0.395, lower 95% +0.114, lower bound at alpha 0.05/6 +0.006. It is not an RR >= 2 bracket, so by rule 5 it cannot be a signal as it stands. It is one lead picked after the fact from seven runs, so it is treated as a hypothesis, tested once on data it has never seen:
- S3 (2021 to the cut) is run for this variant exactly once. Gate: n >= 50, mean R > 0, lower 95% > 0 (the same month-clustered bootstrap).
- Drift null (reported with it): each trade replaced by a random bar on the same chart and side, the same stop distance in ATR and the same number of held bars (stop checked; otherwise leave at the next open), 500 replicates, one segment at a time (development and S3).
- Nothing else is tuned: not the five bars, not the ADX filter, not the exit, not a fixed target. A fixed-target version (for an RR >= 2 signal) would be a new hypothesis and would need its own protocol and data this history can no longer supply.
- Whatever S3 shows, the result is a lead for forward incubation, not an edge claim: the strategy is a long-hold trend follower whose winners average several R, so it also does not fit the product's locked TP/SL display without a separate product decision.

# Live rules: predeclared offline evaluation (2026-12-08)

Offline simulation on MetaQuotes-Demo XAUUSD bid candles, development period only (2010-01-01 to the sealed-reserve cut 2024-05-12; the exposed reserve was not read).
**Not verified trading performance and not a live signal.** Protocol: `evaluation/live-rules/PROTOCOL.md` (written before any outcome; Amendment 1 is labelled post-hoc).
Code: `evaluation/live-rules/{replay,run,diagnostics}.mts`; the replay reuses the live engine's own detectors and pricing and is checked against `evaluateChart` in `tests/live-replay.test.mts`.
Results: `evaluation/reports/live-rules-results.json`, `evaluation/reports/live-rules-diagnostics.json`. Charts 1H, 4H, 1D (bias 4H, 1D, 1W), spread 0.30, R:R >= 2 priced levels.

## Findings
1. **No edge was found.** All live-rule variants have mean R near zero. Plain SL/TP bracket orders, pooled 1H+4H+1D, 2010-2024: old stops (A0) n=1773, win 31.4%, mean R -0.006 (95% lower bound -0.068), profit factor 0.99; new stops + cooling-off (B0) n=1240, win 32.9%, mean R +0.009 (lower bound -0.064), PF 1.01. Break-even win rate at 2R is 33%.
2. **The wider stop and the cooling-off did not reduce stop-outs.** As a bracket order, 68.6% (A0) and 67.1% (B0) of trades end at the stop. With the engine's "close beyond the structure" exit, B0's stop-touch share is 31% only because 41% of its trades are relabelled invalidation exits (win rate 27.7% vs 31.3%, mean R -0.016 vs -0.005): the losses moved, they did not go away. The earlier expectation of fewer stop-outs was wrong. Cooling-off alone (A1) cut trades by 8% with no measurable change in expectancy.
3. **The detectors do not beat random entries.** Random bias-aligned entries with the same gates, pricing and trade frequency (200 seeds) have mean R -0.026 (A0) and -0.004 (B0); 25.5% and 38.0% of random runs do at least as well as the detectors.
4. **The book-sourced filter family failed.** 16 configs (detector x ADX 20/25 x structure with/without) on 2010-2016: 15 had mean R < 0; the best (compression, ADX >= 25) had +0.031 (n=263, lower bound -0.109). It failed the confirmation (2017-2020: mean R -0.004, lower bound -0.181), so nothing was selected and the final segment (2021-2024) was never used. Higher-chart ADX >= 25 and "structure with the trade" (the Setup Score ingredients) did not improve results.
5. **Costs matter.** At a 0.60 spread both A0 and B0 are negative (-0.031 and -0.024 mean R).
6. **Why about two thirds of signals hit the stop.** With a target of 2R and no entry edge, the arithmetic is a win rate near 1/3, whatever the stop width. Only a real entry edge, or a lower reward-to-risk (which the product forbids), changes that.

## Not supported / hypotheses only
* On the 1D chart (n=51-57) mean R was +0.26 to +0.36 and on 4H slightly positive. That was seen after the fact, on development data that includes gold's 2019-2024 uptrend, with small samples and bootstrap bounds below zero. It is a hypothesis for a forward (incubation) test, not a finding.
* The five other books (Hyndman/Athanasopoulos, Shiller, Douglas, Aronson, Davey) give no entry or stop rule; Aronson and Davey set the evidence standard used here.

## Limits
Demo-feed candles, constant spread, no commission or slippage beyond stop gaps, no historical news calendar (the calendar covers 2026-2027 only), 1m-30m charts not evaluated. Development data was also used by earlier phases for other engines; there is no untouched out-of-sample period (the reserve is exposed). A new idea needs a new written protocol and fresh data, otherwise further searching on this history is data mining (Aronson, ch. 6).

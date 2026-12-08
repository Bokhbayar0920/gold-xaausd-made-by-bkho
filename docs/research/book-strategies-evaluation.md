# Book strategies, tested one by one

Offline simulation on MT5 demo-feed bid candles (XAUUSD), development period only (2010 to the 2024-05-12 cut; the exposed reserve was not read). Not verified trading performance. Protocol, written before running: `evaluation/book-strategies/PROTOCOL.md` (plus Amendment 1). Code: `evaluation/book-strategies/{strategies,common,run,lead}.mts`. Raw numbers: `evaluation/reports/book-strategies-results.json`, `book-strategies-lead.json`. User authorization: "strategy tus bureer ni backtest hii".

## What the nine PDFs contain

| Book | Complete trade recipes? | Used here |
|---|---|---|
| Lien | Yes: inside-day breakout, false-breakout filter, perfect order, 20-100 momentum, fading double zeros, waiting for the real deal, fader, channel, news, 7-day turn | 4 tested (inside-bar, failed-breakout, perfect order, momentum); the rest need FX-specific units, intraday FX sessions or discretionary lines |
| Donnelly | Yes: the "Seven Deadly Setups" (slingshot, hammer/star, deviation, volume spike, broken triangle, double/triple top, Sunday gap) | slingshot and the double top/bottom; the others lack a numeric rule or need volume / FX-specific data |
| Murphy | Patterns with measured objectives (double top/bottom, head and shoulders, triangles, flags, rectangles); MA crossovers | double bottom; the measured objective equals about 1R when entering at the neckline, so it cannot meet RR >= 2 as written |
| Harris | Costs and order mechanics, no entry rule | spread gate |
| Davey, Aronson | Process and evidence standard | the protocol itself |
| Hyndman/Athanasopoulos, Shiller, Douglas | Forecasting methods, valuation history, psychology; no trade rule | none (nothing invented to fill the gap) |

## Results (fixed 2R bracket, spread 0.30, 1H+4H+1D pooled, 2010-2020)

| Strategy | n | Win | Mean R | Lower bound (alpha 0.05/6) | Random-entry null p | Gate |
|---|---|---|---|---|---|---|
| L1 inside-bar breakout | 782 | 31.7% | -0.053 | -0.185 | 0.22 | FAIL |
| L2 failed-breakout 20/2/3 | 778 | 29.8% | -0.111 | -0.239 | 0.96 | FAIL |
| L3 perfect order | 368 | 31.8% | -0.046 | -0.232 | 0.48 | FAIL |
| L4 momentum 20-100 | 1080 | 31.5% | -0.062 | -0.175 | 0.40 | FAIL |
| D1 slingshot reversal | 2030 | 33.1% | -0.012 | -0.093 | 0.14 | FAIL |
| M1 double bottom | 557 | 36.1% | +0.079 | -0.051 | 0.06 | FAIL |

No strategy passed; S3 (2021-2024) was therefore not opened for any of them. Spread 0.60 made all but M1 worse. M1's positive sign comes from its long side (+0.186, n 278) and the 1H chart; its short side is -0.03. Bonferroni correction is why a 0.06 null p does not count.

## The one lead (Amendment 1)

L3 with Lien's own exit (no target; leave at the next open when the SMA stack breaks; stop = formation low), information only because it is not an RR >= 2 bracket:
- development: n 390, mean R +0.395, lower 95% +0.114, lower bound at 0.05/6 +0.006, win 31.5% (winners average several R), average hold 17.6 bars, drift-null mean -0.129 (p 0.002); both sides positive (long +0.347, short +0.454);
- S3 (run once, never used before for it): n 126, mean R +0.157, lower 95% -0.225, drift-null p 0.022: the sign held, the gate (lower 95% > 0) FAILED.

Reading: not confirmed, not refuted. It was one lead picked after the fact from seven runs; p-values from the drift null are not corrected for that. It is a trend follower with a variable exit, so it does not fit the product's locked TP/SL and RR >= 2 display.

## Conclusion

1. With RR = 2 brackets, the book recipes tested alone behave like the old engine: win rate 30-33% (break-even 33.3%), mean R about 0. Rebuilding the engine's detectors from the PDFs would not change that, so the engine was NOT rewritten.
2. About two thirds of fixed-2R trades hit the stop when the entry has no edge. Only a measured edge changes this.
3. The only unrefuted lead is a long-hold trend-follow exit idea, which needs forward incubation, not more search on this history (2010-2024 has now been used for three families).

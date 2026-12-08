# Cross-market check of the perfect-order lead - predeclared protocol

Written 2026-12-08, BEFORE any outcome on these symbols was computed (only the fetch of bars has happened). Authorized by the user
("tiim bugdiig ni hii", after the offer of exactly this test). Offline simulation on demo-feed history (MetaQuotes-Demo bid candles).
Not verified trading performance, not a signal, never an order. Research only: the product stays XAUUSD (docs/MAIN_GOAL.md).

## Question
The only positive lead found on gold is L3B: Lien's perfect order with Lien's own exit (no target; leave at the next open once
the SMA stack 10>20>50>100>200 breaks; stop below the formation bar). It was positive on 2010-2020 gold (+0.395 R), did not confirm on
2021-2024 gold (+0.157, lower bound -0.225), and was picked after seven runs. Does the SAME frozen rule show an edge on markets it was
never examined on? These bars are unexamined for this rule. A pass makes the rule a plausible general mechanism; a failure says the gold lead
was most likely selection luck.

## Rules (nothing is tuned; no parameter is changed from the gold evaluation)
* Detector: `evaluation/book-strategies/strategies.mts` L3, unchanged (hash recorded in the results file). Exits: L3B exactly as
  `perfectOrderBookExit` in `book-strategies/common.mts`; the fixed bracket (target = fill + 2 x risk, a bar touching both = the stop)
  for H2.
* Closed bars; both sides; charts 1H, 4H, 1D pooled and per chart; fill = signal-bar close + spread; risk 0.5-4 ATR; spread <= 20% of risk and <= 0.5 ATR;
  one trade at a time per symbol and chart; trades unresolved at the end of the data are dropped; first 210 bars skipped (warm-up).
* No news skip (the calendar does not cover the history, as in the gold runs). Server time -> UTC with `research/src/time.mts`
  (validated on this server's XAUUSD clock; the same server clock serves every symbol).
* Spread, declared now in price units from round typical retail values, not from data: EURUSD 0.00010, GBPUSD 0.00015, USDJPY 0.015, XAGUSD 0.030.
  Sensitivity: every spread doubled (reported, not a gate).
* Symbols: EURUSD, GBPUSD, USDJPY, XAGUSD, only those that the terminal serves with at least 8 years of H1 bars. Fixed before any outcome; no
  symbol is added or dropped afterwards. Bars from 2010-01-01 (or the first available) to the fetch time.

## Hypotheses and gate (both must hold for a claim; alpha split 0.05/2 = 0.025 each)
* **H1: L3B, all symbols and charts pooled.** **H2: L3 with the fixed 2R bracket** (the only form that meets RR >= 2).
* A hypothesis PASSES only if ALL hold: n >= 200 trades; mean R > 0; the one-sided lower bound of the mean R at alpha = 0.025 from a
  month-clustered bootstrap (10,000 resamples; trades of all symbols in the same calendar month stay together, which also covers the
  common dollar factor) is > 0; the matched random-entry null (same symbol, chart, side, stop distance in ATR and, for H1, holding bars; 500
  replicates) has p <= 0.05; the mean R is positive on at least 3 of the symbols.
* Run exactly once. Whatever the result, it is reported; nothing is re-run with another symbol, chart, parameter or cost.

## Interpretation (fixed now)
* PASS of H1: L3B stays the primary forward hypothesis, now with a plausible generic mechanism; it is still NOT an RR >= 2 signal and
  NOT evidence for the product. PASS of H2: the fixed-2R perfect order becomes a candidate to add to the forward test as a new, separately
  frozen track (a new ledger, not an edit of the running one).
* FAIL of H1: the gold lead is treated as most likely luck; the forward track keeps running only as the declared primary.
* A pass on other markets never changes the gold forward verdict, which only the gold forward ledger can give.

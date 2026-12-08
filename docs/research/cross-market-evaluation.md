# Cross-market check of the perfect-order lead (2026-12-08)

Offline simulation on MetaQuotes-Demo bid candles; not verified trading performance; research only (the product stays XAUUSD).
Protocol: `evaluation/cross-market/PROTOCOL.md` (written before any outcome; run once). Code: `evaluation/cross-market/{fetch.py,run.mts}`;
results: `evaluation/reports/cross-market-results.json`.

## Question
Does the gold-only lead L3B (Lien's perfect order, Lien's own exit) show an edge on markets it was never examined on, with the SAME frozen
detector and gates? Symbols EURUSD, GBPUSD, USDJPY, XAGUSD; charts 1H, 4H, 1D; 2010/2011 to 2026-12; declared spreads 0.0001 / 0.00015 / 0.015 / 0.030.

## Result (gate: n >= 200, mean R > 0, lower bound at alpha 0.025 > 0, null p <= 0.05, positive on >= 3 symbols)

| | n | mean R | lower bound | win | PF | null p | symbols positive | verdict |
|---|---|---|---|---|---|---|---|---|
| **H1: L3B** (Lien exit) | 2256 | -0.041 | -0.118 | 29.7% | 0.93 | 0.124 | 1 of 4 | **FAIL** |
| **H2: L3 fixed 2R** | 2099 | -0.014 | -0.086 | 33.0% | 0.98 | 0.066 | 1 of 4 | **FAIL** |

Per symbol (H1 / H2 mean R): EURUSD -0.120 / -0.037; GBPUSD -0.001 / -0.031; USDJPY +0.002 / +0.065; XAGUSD -0.031 / -0.058.
Doubling the spread: H1 -0.078, H2 -0.046. Both sides and all three charts are non-positive for H1.

## Reading
The gold lead (+0.395 R on 2010-2020, +0.157 with a lower bound of -0.225 on 2021-2024) does not generalise: on 2256 trades of four never-examined
markets the same rule is slightly negative and fails every gate. Combined with the gold confirmation failure, the most likely explanation is
selection luck among the seven gold runs (the protocol's own interpretation rule). The fixed-2R perfect order, the only form that meets R:R >= 2,
is break-even before costs and negative after, like the other book recipes. Caveats: 1H dominates the sample; FX spreads are declared round
numbers, not measured; no news filter is applied historically; the terminal serves at most about 100,000 1H bars per symbol (EURUSD, GBPUSD and USDJPY
start in late October 2010).

## Consequence
L3B stays only as the declared primary track of the running gold forward ledger (it costs nothing to keep and is the honest test of the
gold-specific hypothesis); expect it to fail. No new track is added (H2 failed). The result is not evidence about the product's live engine,
which only its own forward track (LIVE, LIVEB) can answer.

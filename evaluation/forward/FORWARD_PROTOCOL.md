# Forward test of the 9-book strategies - predeclared protocol

Written 2026-12-08, BEFORE the first ledger entry and before any forward bar existed (revised the same day, before the freeze and with an empty ledger, to add the product-engine tracks of section 2b). Offline paper tracking on demo-feed
bars (MetaQuotes-Demo XAUUSD, bid). Not verified trading performance, not a live signal, never an order.

## 1. What "forward" means here

- **Freeze: 2026-12-09T00:00:00Z.** A trade can be opened only by a bar that CLOSES after the freeze. The freeze is a
  future instant on purpose, so no counted bar existed when the rules were fixed.
- **Not forward:** everything up to 2026-12-04 (the research dataset) and the bars of 2024-05-12 -> 2026-12-04
  (the EXPOSED reserve). Those bars are used only as indicator warm-up; the runner cannot emit or score a trade
  whose signal bar closed at or before the freeze. The reserve is not evaluated by this test.
- Pinned (SHA-256 recorded in the ledger at its first run; the runner refuses to run if any changes): this file,
  `rules.mts`, `evaluation/book-strategies/strategies.mts`, `lib/signal/calendar.ts`, `lib/signal/setups/ta.ts`,
  `research/src/time.mts`. A changed rule is a NEW test with a new ledger, never an edit.
- The product-engine files (`live.mts`, `lib/signal/live/engine.ts`, `lib/signal/live/rules.ts`) are pinned separately: if the
  product engine is edited later, only LIVE and LIVEB are suspended (their recorded trades stay, nothing new is appended)
  because a modified engine is not forward evidence for the frozen one. The book tracks keep running.

## 2. Tracks (the strategies of the 9 books)

Lien (4), Donnelly (1) and Murphy (1) supply the six detectors; their definitions are the unchanged
`strategies.mts` of the development evaluation (PROTOCOL.md there). Harris (costs), Davey and Aronson (incubation
and statistics) are the METHOD of this test, not tracks; Hyndman/Athanasopoulos, Shiller and Douglas contain no
trade rule and are not turned into tracks.

| Track | Rule | Role |
|---|---|---|
| **L3B** | Lien perfect order, Lien's own exit (no target; leave at the next open once the SMA stack 10>20>50>100>200 breaks; the stop stays) | **PRIMARY** hypothesis |
| L1, L2, L3, L4, D1, M1 | the six detectors with a fixed bracket: stop from the detector, target = fill + 2 x risk (RR = 2) | secondary |

Common mechanics (identical to development): closed bars only; both sides; charts 1H, 4H, 1D each tracked
separately and pooled for the verdict; fill = signal-bar close + 0.30 (one declared spread; the observed bar spread is
stored for reference only); risk 0.5-4 ATR; spread <= 20% of risk and <= 0.5 ATR; 1H signals in a high-impact news
window are skipped; one open trade per track and chart; a bar touching both stop and target counts as the stop; levels
are locked at first observation.

## 2b. Tracks of the product engine (a separate question from the books)

The signals users see come from `lib/signal/live/engine.ts` as it is at the freeze (day-range stop buffer 0.2 ATR14(1D), 4 h
cooling-off, detectors liquiditySweep / trendPullback / compressionBreakout, higher-chart ADX >= 20, R:R >= 2, risk 0.5-4 ATR, spread
gates). Charts 1H (bias 4H), 4H (bias 1D), 1D (bias 1W); 1m-30m are not tracked (the stop rule makes them structurally flat).

| Track | Exits |
|---|---|
| **LIVE** | the engine's own: stop touch, target touch, or a close beyond the setup's structure |
| **LIVEB** | a plain SL/TP bracket: stop touch or target touch only (what a user who places the order gets) |

Same fill (close + 0.30), same news-window skip (the product skips high-impact releases on charts up to 1H; the calendar covers
2026-2027), same one-trade-at-a-time and bar-touches-both = stop rules. `validate.mts` shows the forward replay equals the development
replay (`evaluation/live-rules/replay.mts`) trade for trade on development bars.

## 3. Ledger

`ledger.json` is append-only: a trade's key is `track:chart:side:signalCloseTime`. Each run replays the frozen rules
over all closed bars from the freeze; new trades are appended with their locked levels; open trades are resolved on
later runs. If a replay ever disagrees with a recorded level or a closed result (repainting, a revised bar, a data
gap) the disagreement is appended to `mismatches` and the recorded value stays; any mismatch must be explained in the
report before a verdict is read.

## 4. Decision rule (fixed now)

- No verdict for a track before **n >= 50 closed trades** on all charts pooled. No stopping earlier for a good-looking
  streak; no extending after a bad one.
- **PASS** = mean R > 0 AND the one-sided lower bound of the mean R from a month-clustered bootstrap (10,000 resamples)
  > 0. Alpha: 0.05 for the primary track L3B; 0.05/6 for each of the six secondary book tracks; 0.05/2 for each of the two
  product-engine tracks (their own family, answered separately from the books). Otherwise FAIL.
- A PASS is evidence that justifies the next step (a larger forward sample or a labelled "unproven" display), not proof
  of an edge, and a PASS of a secondary track never rescues a failed primary.
- Futility flag (information only, nothing stops): n >= 30 and cumulative R <= -15.
- The primary result is reported whatever it is. Nothing is tuned, re-defined or added after the freeze.

## 5. Expected time to a verdict (from development trade rates, 2010-2020, pooled charts)

Development rates (trades per year, charts pooled): books L3B 35, L3 34, M1 51, L2 71, L1 71, L4 98, D1 185; product engine LIVE 95,
LIVEB 86. So n = 50 takes about 3 months (D1), 6 (L4, LIVE, LIVEB), 8 (L1, L2), 12 (M1), 17 (**L3B, the primary**) and 18 (L3) months.
Until then the ledger is nearly empty and every verdict reads "insufficient": that is the correct output, not a failure. A faster
answer exists only by opening the exposed reserve, a different and weaker test that is not part of this protocol. `run.mts` writes
the per-track estimate to `evaluation/reports/forward-status.json`.

Replay correctness is checked by `validate.mts`: on development bars (<= the OOS cut) the forward replay reproduced the
development simulators trade for trade for all 9 tracks x 3 charts (identical counts, entry times and summed R).

## 6. Running

`python -I evaluation/forward/fetch.py` (read-only MT5 copy to the gitignored `evaluation/forward/data/`; never touches
`research/data/raw/`) then `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/forward/run.mts`.
Run at least daily (hourly is fine and harmless). No scheduled task is installed by this protocol.

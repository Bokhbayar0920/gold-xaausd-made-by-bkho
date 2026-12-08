# Live-rules evaluation protocol (written BEFORE any outcome was computed)

Authorized by the user on 2026-12-08 ("backtest hiihiig zovshoorch bna"). This is an offline simulation on
demo-feed history, not verified trading performance. It does not change production code or any hash-pinned file.

## Questions
1. Did the new stop placement and cooling-off (day-range buffer + 4h cool-down, `lib/signal/live/rules.ts`) change the stop-out share
   and expectancy of the live engine compared with the old stops? (`A0` vs `B0`, no selection involved.)
2. Does any single, book-sourced filter combination of the live engine have a positive expectancy that survives a
   chronological confirmation? If none does, the answer is "no": nothing is selected and nothing is claimed.

## Data
* `research/data/raw` H1, H4, D1, W1 (MetaQuotes-Demo bid candles, UTC-converted by `research/src/time.mts`).
* Only bars that closed before the sealed-reserve cut 2024-05-12 (`research/reports/oos-seal.json`). The reserve is already
  EXPOSED, so it is never read. Trades unresolved at the cut are censored and excluded.
* Charts: 1H (bias 4H), 4H (bias 1D), 1D (bias 1W). 1m-30m are excluded: the new stop rule makes them structurally flat and no
  such history is in scope. The high-impact calendar only covers 2026-2027, so no news block applies historically (a limitation).

## Mechanics (identical to `lib/signal/live/engine.ts`, checked by a consistency test)
* Closed bars only; trigger on bar i's close; fill = close + spread (0.30); R:R >= 2 on the priced levels; stop 0.5-4 ATR; spread <= 20% of risk and <= 0.5 ATR.
* One setup per chart at a time. A setup ends on stop touch (exit at the worse of stop and the bar's open), target touch (exit at target),
  or a close beyond the structure (exit at that close). A bar touching both counts as stopped.
* Result in R = (exit - fill) / (fill - stop), shorts mirrored. Costs: the 0.30 spread in the fill; sensitivity 0.60 reported for the headline configs.

## Segments (by trigger-bar close, UTC)
* S1 selection: 2010-01-01 to 2016-12-31. S2 confirmation: 2017-01-01 to 2020-12-31. S3 final: 2021-01-01 to the 2024-05-12 cut.
* Code enforces the order: S2 and S3 are computed only for configs that pass the previous gate (plus the reference configs of Question 1,
  which involve no selection).

## Configurations (19, fixed now; nothing is added after the first outcome is seen)
Reference (Question 1): `A0` old stops (0.1 ATR buffer, no cool-down); `A1` old stops + 4h cool-down; `B1` day-range buffer 0.2, no cool-down; `B0` day-range buffer 0.2 + 4h cool-down.
Family (Question 2), all with day-range buffer 0.2 + 4h cool-down: detectors {all, pullback, sweep, compression} x higher-chart ADX minimum {20, 25}
x higher-chart structure {not opposed, must be with the trade}. (Lien Table 8.2 for ADX 25; Murphy ch. 4 for structure; the three detectors are the engine's.)

## Decision rules
* Selection (S1, pooled over the three charts): among the 16 family configs, take the highest mean R with n >= 150 trades and mean R > 0. None -> nothing selected.
* Confirmation (S2): the selected config passes only if mean R > 0 AND the 95% one-sided lower bound of the month-clustered bootstrap mean R (10,000 resamples, seeded) is > 0 AND n >= 100.
* Final (S3): reported once for the config that passed S2, with the same bootstrap. It is NOT used to pick or tune anything.
* Anything that fails is reported as failed. No config, filter, parameter or segment is added or changed after outcomes are seen; a new idea needs a new written protocol and
  fresh data (the exposed reserve cannot be one).

## Amendment 1 (post-hoc, written AFTER the first run; labelled as such)
The first run (results in `evaluation/reports/live-rules-results.json`, protocol sha256 3edcfeb1...) showed that with the wider stop most
losers became "close beyond the structure" exits instead of stop touches, so the stop-touch share fell without any gain in win rate.
Two diagnostics were added after seeing that. They involve NO selection and change no rule or number:
* `bracketOnly`: trade as a plain MT5 SL/TP bracket (no structure-close exit), which is what a user who places the order actually gets. Reference configs A0, A1, B1, B0 only.
* `random`: a null benchmark of random bias-aligned entries (probability matched to the engine's trade frequency, stop at the last 10-bar low, same gates, same pricing),
  200 seeds, to ask whether the detectors' entry timing beats random entries. Reported as a Monte Carlo p-value (share of null runs with mean R at least the engine's).
These are descriptive; neither can be used to select or tune a config.

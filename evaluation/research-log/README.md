# XAUUSD research log (append-only)

Purpose: stop self-deception from multiple testing. Every XAUUSD strategy idea is written down (rules, data dates, success criterion, number of variants) BEFORE it is tested, every variant tried is counted, and when something looks successful the log says how many tries it came out of.

## Workflow (every idea, no exceptions)

1. **Register first** (before any backtest, optimization or looking at results):
   ```
   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON evaluation/research-log/log.mts register \
     --title "..." --rules "full rule text, parameters and stops" --criterion "what counts as success, decided now" \
     --data-from 2010-01-01 --data-to 2020-12-31 --variants 12
   ```
   `--variants` is the number of rule/parameter variants you are about to try. They are counted the moment they are registered, even if the test is never finished.
2. **Test**, then **record the result** (negative results too):
   ```
   ... log.mts result --register-id R004 --outcome negative|inconclusive|positive --variants-run 12 --summary "numbers"
   ```
   Variants run beyond the plan, or a re-run of the same registration, are added to the count. A `positive` result stores the total number of variants tried and the false-pass odds inside the entry and prints them.
3. **Corrections** are never edits: append `note --text "correction of #12: ..."`.
4. `status` prints the chain check, the git check, the total variant count and the reminder; `verify` exits non-zero if anything was changed.

## Coin-flip rule (hard)

A strategy that cannot beat random entries is DISCARDED for good and never traded. Run the random-entry null (same trade count, sides and stop distances, same costs; at least 500 random versions, e.g. `evaluation/backtester/holdout/null500.mts`), then record it:
```
... log.mts gate --subject "name" --null-p 0.31 --sims 500 --strategy-avg-r -0.009 --null-mean-r -0.019 --source "report path" --basis live
```
The tool computes the outcome (you cannot supply it): p > 0.05 -> DISCARD (final at any number of simulations); p <= 0.05 with >= 500 versions -> PASS; p <= 0.05 with fewer -> INCONCLUSIVE (rerun). A discarded subject can never be re-gated or re-passed; a changed rule is a new registration and counts as a new variant. `may-trade --subject name` exits 0 only for a recorded PASS (UNTESTED, INCONCLUSIVE and DISCARD all block). PASS is necessary, never sufficient: the other gates (confidence interval above 0, out-of-sample confirmation, costs) still apply, and p <= 0.05 among N tries is expected by chance.

## What is counted

- Every XAUUSD variant registered (planned), plus any run beyond plan, plus the retrospective `backfill` entries for work done before this log existed (counted from reports, a **lower bound**; Engine v2 and the earliest exploration could not be counted).
- Not counted: null-model controls (random-entry runs of an already counted rule), re-runs after a pure bug fix are still noted, and tests on other symbols add looks but not XAUUSD variants.

## Guarantees and limits

- Each line chains to the previous one by sha256; editing, deleting, inserting or reordering entries breaks `verify`, and the tool refuses to append to a broken chain. The tool has no edit or delete function, and the clock and ids are set by the tool (not suppliable).
- This is tamper EVIDENCE, not prevention: someone with file access can rewrite the whole file consistently. Truncating the tail is caught only by comparing with git, so commit `LOG.jsonl` regularly (this task did not commit anything).
- Pre-registration is a discipline: the tool can prove a registration's timestamp precedes its result, it cannot prove no test was run before registering.
- The multiple-testing numbers (1 - 0.95^N, Bonferroni 0.05/N) treat the N variants as independent; correlated variants make the effective N smaller. N is the honest upper figure.

# Phase 14.1 — Educational evidence reasoning process

## Prespecified synthetic acceptance criteria

Record these before implementing or running synthetic cases. Reuse `ContextSnapshot` from the existing market-context module; do not read market files or produce a market verdict.

1. A four-category snapshot lists technical, fundamental, sentiment and intermarket evidence without merging their values into a direction.
2. A missing required field stays `missing`; an observation whose availability is after the clock is withheld as `future`.
3. A dated observation older than a declared freshness threshold is `stale`, distinct from `fresh`; a same-name disagreement across available independent sources is `conflicting`.
4. A positioning-share calculation uses both a numerator and a positive open-interest denominator in the same units; synthetic counts 100/200 to 120/300 must report a share **decrease** (50% to 40%) despite a raw-count increase. Missing, zero or noncomparable denominators yield `insufficient`.
5. Two CPI index levels cannot be called a year-over-year inflation-rate change; rate comparisons require matching `year-over-year-percent` units and two dated rates. An index-to-rate comparison yields `insufficient`.
6. A competing-explanation record must preserve at least two explanations and an explicit unresolved reason; no automatic winner or trading action is produced.

The six criteria are measurement and process checks, not evidence of market prediction. The earlier non-blind December 2019 exercise got 4 correct, 2 incorrect and 1 inconclusive; this phase does not repeat it. Vault [[Historical Simulation Integrity]] cautions about unavailable/revised data, [[Research Principles]] about falsifiable claims, and the Phase F.1 lesson about denominators and CPI level/rate confusion. Book associations are not intraday evidence.

## Process

At each replay clock: (a) enumerate required categories and exact measured units; (b) retain source, observation and availability times; (c) classify missing, future, stale, fresh or conflicting; (d) state numerator and denominator for shares and distinguish index levels from rates; (e) write the observed fact, at least two competing explanations, and the specific missing evidence that prevents attribution; (f) score a claim only against predeclared later observations. If information is insufficient, stop the claim there. Keep earlier journal entries unchanged after new facts appear.

## Validation result

Added a small offline measurement helper in `research/src/educational-reasoning.mts` and seven synthetic tests in `tests/educational-reasoning.test.mts`. The helper reuses `ContextSnapshot`; it classifies evidence, checks same-report contract shares, rejects index levels as year-over-year rates, and retains competing explanations without selecting a winner. No replay, app UI or market data was changed.

**Result:** 7/7 synthetic tests passed and direct TypeScript typecheck passed once. The fixtures cover all 6 prespecified criteria: 6/6 demonstrated at the synthetic level. Both previously demonstrated reasoning errors were caught in synthetic analogues (2/2): 100/200 to 120/300 contracts gives a **decrease** from 50% to 40% share, and CPI index values 257 to 258 return `insufficient` for a year-over-year inflation-rate comparison. Separate fixtures classified missing, future, stale, fresh and conflicting evidence, preserved all four context categories, and required two competing explanations plus an unresolved reason.

**Limits:** The freshness threshold is supplied by the caller and does not prove data quality. Same-name value disagreement is a simple conflict flag, not a source adjudication. Unit strings and source dates are supplied metadata; the helper cannot authenticate them, recover missing revisions, measure causal effects or improve historical reasoning accuracy. The synthetic pass rate is **not predictive improvement**, and the prior non-blind 4/2/1 historical score was not rerun. The exposed reserve and mixed raw files were untouched.

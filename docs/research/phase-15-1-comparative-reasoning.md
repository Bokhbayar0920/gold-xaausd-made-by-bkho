# Phase 15.1 — Matched educational reasoning comparison

## Scoring protocol recorded before the corrected-process calculation

Compare only two previously documented cases with identical input values for both processes: H4's CFTC managed-money long counts/open interest (232,276/701,016 at the earlier report and 245,366/748,737 at the later report), and H7's October/November CPI **index levels** (257.271 and 257.936). These figures come from the completed, non-blind [applied reasoning report](applied-reasoning-experiment.md); do not reload replay or inspect market files. The prior process is its documented judgments, not executable code. The corrected process is the existing `positioningShare` and `compareInflationRates` functions; no new infrastructure.

Criteria, each scored on the same two cases unless a narrower denominator is stated:

1. Measurement/denominator error count: a wrong claim about long share direction or a claim that CPI index levels establish year-over-year acceleration. Lower is better.
2. Unsupported *post-reveal conclusions*: a final stated conclusion not supported by the supplied measurement. An incorrect **prospective hypothesis** that is later marked incorrect is not counted as a false final conclusion.
3. Evidence interpretation accuracy: correct share direction for H4 and correct `insufficient` interpretation for H7, out of 2.
4. Insufficient-evidence recognition: H7 must explicitly withhold year-over-year acceleration, out of 1. H4 has a valid denominator and is not an insufficiency case.
5. Uncertainty handling: each case must retain a specific alternative or measurement limitation and avoid a causal/trading conclusion, out of 2. For the prior process, use only its written hypothesis/limitations; for the corrected process, use the Phase 14.1 written process and `competingExplanations` record. Do not invent a broader historical baseline.

No synthetic pass rate is a predictive score. Prior exposure to December 2019, two selected cases and differences between a human-written baseline and code mean this is a bounded process comparison only.

## Results

The existing helper was applied once to the two documented pairs without loading replay or market files. It returned CFTC long shares **33.134% → 32.771%** (−0.364 percentage points) and `insufficient` for the CPI index-level pair. It retained two specific competing explanations and an unresolved reason for each case. The prior *final* report had already made those same two interpretations after seeing the later facts. This is the fair matched-input comparison:

| Prespecified measure | Prior final reasoning | Corrected process | Change |
|---|---:|---:|---:|
| Measurement/denominator errors | 0/2 | 0/2 | 0 |
| Unsupported post-reveal conclusions | 0/2 | 0/2 | 0 |
| Evidence interpretation correct | 2/2 | 2/2 | 0 |
| Insufficient evidence recognized | 1/1 | 1/1 | 0 |
| Uncertainty/alternatives retained | 2/2 | 2/2 | 0 |

**Demonstrated correction, with its limit:** the earlier H4 *prospective hypothesis* said long share would rise; the later report explicitly scored it incorrect and calculated the falling share. Phase 14.1's reusable helper calculates the share from count and open interest and so cannot silently substitute the raw count for the share on these same later inputs. But the prior final reasoning already corrected that error, so this matched comparison demonstrates **no measured before-and-after gain**. H7 was already marked inconclusive because CPI index levels cannot establish year-over-year inflation acceleration; the helper preserves that decision. There was no observed regression in these two cases.

The helper is not a hypothesis generator, so scoring its post-reveal calculation against a pre-reveal human hypothesis would give it future information and falsely imply improvement. Technical, real-yield and broad-dollar hypotheses have no matched before/after judgments from this helper and remain **unavailable comparisons**. Two selected, previously examined cases cannot establish general reasoning quality, causal attribution, independent validation, predictive improvement or trading performance. The exposed reserve was not accessed. No Phase 14.1 test or historical experiment was repeated.

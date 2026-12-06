# Phase 11.1 — Descriptive context evaluation

## Prespecified protocol (before calculation)

Use only the existing guarded December 2019 replay at Phase 10.2 steps 0, 99, 199, 299, 399. Compare the same 13 named slots at each step: four technical measures; DFII10, CPIAUCSL, PAYEMS and FOMC target range; four verified CFTC futures fields; and DTWEXBGS. The technical-only counterfactual retains the four technical fields and marks all nine external slots missing. This is a comparison of documented information, not a reconstructed historical decision.

- Completeness: available valued slots / 13; aggregate across 65 slot-checkpoints.
- Source traceability: available valued slots with a nonempty source and UTC observation/availability times / available valued slots. Also count externally sourced slots separately.
- Freshness: median clock minus observation time in hours among available external slots. If there are none, report undefined. Record observation-to-availability separately from observation-to-clock; do not substitute release age for measurement age.
- Temporal violations: displayed available observations with observedAt or availableAt after the checkpoint clock; count across all available slot-checkpoints. Zero is limited to the guarded replay and these checkpoints.
- Explicit missing evidence: unavailable slots represented by a missing state / unavailable slots; report missing counts too. This measures visibility of gaps, not quality of the evidence.

One snapshot per selected step; no tests of prediction, causal attribution, profitability or independent validation. Prior researcher exposure to December 2019 makes this a non-blind descriptive exercise. The development artifact guard and source pinning must succeed or the evaluation stops. Source-date, quote-vintage and reserve-exposure limits carry through.

## Results

The guarded adapter returned all five prespecified frames. The first script run stopped before results because the declared CFTC slot spelling differed from the existing source constant; the spelling was corrected to `CMX-gold-*` and the calculation then completed. No metric or checkpoint definition changed.

| Replay step | Technical-only available / 13 | Integrated available / 13 | Integrated missing | Median external observation age, hours |
|---|---:|---:|---:|---:|
| 0 | 4 | 8 | 5 | 855 |
| 99 | 4 | 12 | 1 | 202 |
| 199 | 4 | 13 | 0 | 186 |
| 299 | 4 | 13 | 0 | 171 |
| 399 | 4 | 13 | 0 | 187 |

Across 65 slot-checkpoints, technical-only coverage is 20/65 (30.8%); integrated coverage is 59/65 (90.8%), an increase of 39 slots or 60 percentage points. All 20/20 technical-only available slots and 59/59 integrated available slots have nonempty source and UTC time metadata; the integrated view adds 39 externally sourced slot-checkpoints. Missing evidence is explicit in 45/45 technical-only and 6/6 integrated missing slots. Future observed/publication boundary violations are 0/20 and 0/59 respectively. The pooled median observation age of the 39 external slots is 187 hours; technical-only external freshness is undefined. Per-checkpoint medians vary from 171 to 855 hours, so a populated card does not imply a current-period measurement.

**Practical interpretation:** The added sources replace generic missing categories with dated, attributable observations and show the transition from five gaps at step 0 to none in the chosen 13-slot schema by step 199. They also make stale measurements and delayed publication visible. Completeness is relative to this deliberately small schema, not all evidence needed to explain the market. A zero violation count confirms only this guarded implementation and five sampled frames; it cannot prove historically faithful quote vintages or exact intraday release times. CFTC page revisions, incomplete Fed coverage, absent consensus/surprise and OTC positioning, the exposed non-pristine reserve, and prior researcher exposure remain limits. No causal, predictive, or independent-validation result follows.

Sources: [Phase 10.2 journal](phase-10-2-applied-historical-journal.md), [Phase F.1 technical-only case](phase-f-1-2019-context-case-study.md), [Phase 08.10 integrated case](phase-08-10-unified-2019-case-study.md). Methodological scope: vault `[[Historical Simulation Integrity]]` (Aronson 2007 ch. 1 pp. 29–30; Davey 2014 ch. 11 pp. 93–101) and `[[Research Principles]]`; these are research-method cautions, not independent evidence about this XAUUSD period.

# Bounded applied reasoning experiment — December 2019

## Protocol and hypotheses recorded before this run's later frames

This is **non-blind**: the researcher previously saw the Phase 08.10 case and Phase 10.2 five-step journal, including some later values. The following is a transparent retrospective consistency exercise, not independent validation or a forecast. Use only guarded replay steps 0, 99, 199 and 399. Record values at a step before reading the next. Gold is the approved demo bid H1 close, not an execution price. All pairs below are historical co-occurrences, not causal or trading rules.

Scoring: each H1–H6 is one binary claim. Correct if its exact conjunction/inequality holds, incorrect if all needed values exist but the claim fails, inconclusive if any required value or comparable period is absent. H7 is scored inconclusive unless the replay provides a comparable year-over-year inflation-rate estimate for both October and November using initial releases. Do not infer inflation acceleration from two CPI *levels*. Report correct/incorrect/inconclusive counts and correct share of conclusive claims. Reference A is a 50% random binary reference for H1–H6 (expected 3/6 correct, not a statistical test). Reference B is numerical persistence for H1: step-0 log-return SD carried unchanged to step 399; report its absolute and percent error. These baselines are descriptive and do not imply significance.

| ID | Historical non-trading hypothesis | Initial supporting evidence / vault connection | Competing explanation and uncertainty | Later check |
|---|---|---|---|---|
| H1 technical/quantitative | At step 399, trailing log-return SD differs by no more than 10% of its step-0 estimate. | Step 0 has a measured SD; [[Research Principles]] asks for a measurable threshold. | Window lengths may differ; stable estimate may be accidental. | Steps 0→399; compare absolute relative change. |
| H2 real yield | Between steps 0 and 399, latest available DFII10 and gold close change in opposite signs. | Step 0 has dated DFII10; [[Gold Macroeconomic Associations]] records a negative association at other frequencies. | Policy, dollar, feed and timing can compete; ALFRED is dated, not intraday. | Steps 0→399. |
| H3 broad USD | Between steps 0 and 399, latest available DTWEXBGS and gold close change in opposite signs. | Step 0 has dated broad USD; [[Gold and the US Dollar]] records a broad historical claim. | Broad index is not ICE DXY or an intraday measure; quote effects compete. | Steps 0→399. |
| H4 positioning | The managed-money long share of COMEX gold open interest is higher at step 399 than at step 99. | Step 0 positioning is missing; first eligible CFTC report is needed. The report is a futures proxy only. | Changes in denominator, other categories, and reporting lag can explain a share change. | Steps 99→399. |
| H5 fundamentals/market | CPIAUCSL and PAYEMS latest *levels* both advance from step 0 to step 199, while gold close is higher at step 199. | Step 0 has October levels; release chronology is central to [[Historical Simulation Integrity]]. | Level increases do not measure surprises or causes of a price change. | Steps 0→199. |
| H6 positioning | Managed-money short share of COMEX gold open interest is lower at step 399 than at step 99. | CFTC shares can be compared after their verified release boundaries. | Reporting lag and open-interest denominator changes compete. | Steps 99→399. |
| H7 inflation interpretation | November year-over-year CPI inflation accelerated versus October. | CPI level is available in the replay. | Two adjacent index levels do not establish year-over-year rates or inflation surprises. | Require comparable initial-release year-over-year rates; otherwise inconclusive. |

**Availability boundary:** read the existing `loadHistoricalReplay`/`historicalFrame` only, assert each cited observation was available by the frame clock, and never use mixed/raw or exposed-reserve files. No experiment may be interpreted as predictive performance.

## Results

The existing guarded replay returned steps 0, 99, 199 and 399 in order. For every available value used below, `observedAt` and `availableAt` were at or before its frame clock; step-0 CFTC fields were explicitly missing. The first inline read command failed on shell quoting before any frame loaded; a PowerShell here-string rerun completed with no application code or source data changes.

| ID | Subsequently revealed facts | Score |
|---|---|---|
| H1 | SD 0.001023713 → 0.001109855: +0.000086142, or +8.41%, inside the declared 10% band. | Correct |
| H2 | DFII10 0.18% → 0.15% (−0.03 percentage points); gold bid close 1475.37 → 1520.21 (+44.84 USD/oz). Opposite changes. | Correct |
| H3 | DTWEXBGS 117.2188 → 115.2705 (−1.9483 index points); same gold close change +44.84 USD/oz. Opposite changes. | Correct |
| H4 | CFTC managed-money long / open interest 232,276/701,016 = 33.134% at step 99; 245,366/748,737 = 32.771% at step 399. Share fell 0.364 percentage points despite the higher raw long count. | Incorrect |
| H5 | CPI index 257.271 → 257.936 (+0.665), PAYEMS 151,945 → 152,252 (+307 thousand), gold bid close 1475.37 → 1477.08 (+1.71 USD/oz) by step 199. The conjunction holds. | Correct |
| H6 | CFTC managed-money short / open interest 24,314/701,016 = 3.468% → 26,520/748,737 = 3.542%. Share rose 0.074 percentage points. | Incorrect |
| H7 | The replay displays October and November CPI index levels, but not comparable October and November **year-over-year inflation rates**. A higher index level cannot establish acceleration. | Inconclusive |

**Score:** 4 correct, 2 incorrect, 1 inconclusive; 4/6 = 66.7% of conclusive claims. Reference A's 50% random binary expectation is 3/6, so the observed count is one higher, with no significance claim: six selected, correlated, non-blind claims are too small and contaminated by prior exposure. Reference B (carry step-0 SD unchanged) has absolute error 0.000086142, 8.41% of the starting estimate; H1's broad 10% tolerance cleared that bar and does not show improved numerical forecasting. There is no measured predictive or trading performance.

**Reasoning errors and limits:** H4 demonstrates denominator neglect: a higher raw long count coincided with a lower share of open interest. H6's assumed short-share decline failed. H5's true co-occurrence is not evidence that CPI or payroll caused the gold close change; they describe different periods, and no consensus/surprise or intraday causal design exists. H7 prevents a level-versus-rate substitution. H1 compares unequal trailing sample sizes (201 and 500 completed candles), so the 8.41% difference is descriptive rather than evidence of volatility stability. DFII10 is a real-yield proxy, broad USD is not ICE DXY, CFTC measures futures rather than OTC XAUUSD, and the demo-bid quote vintage is unverified. The researcher had previously seen this period; the exposed reserve was not read. No entry, exit or actionable recommendation follows.

Knowledge basis: vault `[[Gold Macroeconomic Associations]]` cites Barsky et al., *What Drives Gold Prices?* (2021), figs. 4–6, at annual/quarterly/daily frequencies; `[[Gold and the US Dollar]]` records Lien, *Day Trading and Swing Trading the Currency Market*, 2nd ed. (2009), ch. 10 p. 181, as opinion; `[[Historical Simulation Integrity]]` cites Aronson (2007), ch. 1 pp. 29–30, and Davey (2014), ch. 11 pp. 93–101, for data/timing cautions. These notes did not independently verify an intraday causal claim. Original replay source checks are in [Phase 08.10](phase-08-10-unified-2019-case-study.md); prior exposure is documented in [Phase 10.2](phase-10-2-applied-historical-journal.md).

# Phase 05 - Independent root cause analysis

Review date: 2026-12-05. Reviewed commit: `7cdc7f6f34382ee70cd762bb88cb4fcef46d0dec`.

Scope: XAUUSD, offline historical research only. The evidence describes simulations on MetaQuotes-Demo bid history, not verified trading performance. This review changes no strategy, parameter, indicator, filter, production code, research code, protocol, ledger or evaluation artifact. No sealed-reserve outcome was calculated. Prior reports reviewed: [Phase 01](phase-01-report.md), [Phase 02](phase-02-report.md), and [Phase 03 with Phase 04 closeout](phase-03-report.md). Phase 04 is section 8 of the Phase 03 report; there is no separate Phase 04 report.

## 1. Assessment and evidence standard

The negative headline results are reproducible. Their immediate mathematical explanation is that realized losses outweigh realized gains, with transaction costs making that imbalance worse. **Costs are a demonstrated contributor, but are not a demonstrated sole cause:** five groups remain negative at the lightest tested costs. Range 1H crosses from a slightly positive point estimate to a negative one when headline slippage and commission are added, but both estimates have intervals spanning zero.

No new arithmetic error was found in the reviewed v2 execution and aggregation paths that explains away the losses. Reproduction establishes consistency with the implemented model, not that the model describes actual execution. Important simulation and inference limitations remain.

The implementation differs materially from the books. Those discrepancies are verified facts; attributing the losses to any particular discrepancy is an untested hypothesis. These results neither validate nor refute the books' original methods.

Evidence labels used below:

- **Verified:** directly supported by committed artifacts, inspected source/book passages, or deterministic development-only arithmetic.
- **Plausible:** a mechanism exists, but its contribution has not been isolated.
- **Unknown:** the required observations or comparisons are absent.

## 2. Verification of Phase 03 and Phase 04

### Method and preservation

The starting checkout was at the reviewed commit. Research, strategy sources, tests and earlier reports matched it; pre-existing modifications were confined to `mt5_bridge/`. Existing tracked files and non-ignored untracked files were hashed for preservation checks.

A temporary reviewer script outside the repository read the six relevant ledgers, verified their file hashes and chains, and selected only `segment === "development"` and `observation === "first-observed"`. It loaded the local frozen history through `loadSeries`, immediately restricted it using `developmentSeries`, and asserted that every supplied candle closed by the cut, **2024-05-12 00:00 UTC**. Only the existing 48 protocol-v2 scenarios per group were reproduced in memory using `simulateRecords` and `summarizeTrades`. Neither the evaluation writer nor the ledger/freeze generators were run. No additional cost scenario or alternative strategy was evaluated.

**All 288 scenario summary objects and all six headline objects matched the committed JSON exactly**, including counts, expectancy, bootstrap intervals, Wilson intervals, profit factors, drawdown, and headline distributions. Both engines' cross-chart overlap values also matched. Separate sums of trade R, positive R and negative R verified the mean and profit-factor arithmetic; matched trade-level cost identities were checked to numerical tolerance. Bootstrap reproduction uses the frozen implementation and seeds, rather than a second independently written bootstrap engine. The statistical assumptions were reviewed separately below.

Primary evidence: [evaluation.json](../../research/reports/evaluation.json), [evaluation.mts](../../research/src/evaluation.mts), [execution2.mts](../../research/src/execution2.mts), [stats.mts](../../research/src/stats.mts), [protocol-v2.json](../../research/reports/protocol-v2.json), and [ledger-index.json](../../research/reports/ledger-index.json).

### Verified headline results

R is net price P&L per ounce divided by the ledger's displayed entry-to-stop distance. Headline costs are spread $0.30/oz, adverse slippage $0.10/oz on entry and stop exit, commission $0.07/oz per round trip, and next-open entry.

| Group | Resolved / target / stop | Expectancy R [95% week-cluster interval] | R-based profit factor [95% interval] | Total R | Maximum sum-R drawdown |
|---|---:|---|---|---:|---:|
| Strict Trend 1H | 224 / 56 / 168 | -0.2497 [-0.4487, -0.0608] | 0.6811 [0.4817, 0.9233] | -55.9329 | 55.9329 |
| Strict Trend 30m | 119 / 24 / 95 | -0.3796 [-0.6403, -0.0915] | 0.5398 [0.2879, 0.8633] | -45.1762 | 48.1599 |
| Strict Trend 15m | 72 / 19 / 53 | -0.1484 [-0.5493, 0.3001] | 0.8080 [0.3650, 1.4811] | -10.6831 | 13.9371 |
| Range 1H | 156 / 35 / 121 | -0.0542 [-0.3520, 0.2597] | 0.9322 [0.5716, 1.3955] | -8.4565 | 30.3620 |
| Range 30m | 122 / 19 / 103 | -0.4442 [-0.6860, -0.1698] | 0.4894 [0.2767, 0.7639] | -54.1929 | 62.5148 |
| Range 15m | 41 / 9 / 32 | -0.3312 [-0.7240, 0.1350] | 0.5996 [0.2280, 1.1794] | -13.5789 | 15.6296 |

All headline observations resolve; open, censored and invalid counts are zero. These counts are also zero in all 288 scenarios. Thus exclusion of unresolved observations does not explain this evaluation's losses. Headline positive-P&L counts equal target counts here; these concepts need not coincide generally, as the gap-entry tests demonstrate.

The original headline table, Wilson intervals, Strict Trend 1H distribution, gap counts and Phase 04 classifications agree with the artifacts at their displayed precision. Strict Trend 1H/30m and Range 30m have pointwise expectancy intervals wholly below zero. The other three include zero; they have observed sample losses but inconclusive underlying-mean estimates. There are exactly ten positive point estimates across the grid, all Range 1H, and none has an expectancy interval excluding zero. No group is selected or ranked by these comparisons.

### Reporting corrections identified

1. **Phase 03 section 3's risk claim is wrong.** The phrase "about USD 1.3" does not describe the evaluated ledgers. The $1.30 distance belongs to synthetic `LONG`/`SHORT` fixtures in [research-evaluation.test.mts](../../tests/research-evaluation.test.mts). Actual distances are tabulated below. The text's origin cannot be proved, but treating the fixture as empirical would exaggerate normalized costs.
2. **One sensitivity-table entry is wrong:** Range 15m, spread 0.15, zero slippage/commission, next-open is **-0.2111R**, rounding to **-0.21R**, not -0.22R. Its conclusion remains negative.
3. **"Cost is the dominant sensitivity" is narrower than a root-cause conclusion.** The grid varies costs and fill timing, not pattern fidelity, economic conditions or other model assumptions. It establishes cost sensitivity within that grid, not that costs dominate every possible explanation.
4. **"Next-open" is not uniformly pessimistic.** At headline costs its expectancy minus trigger-close is -0.0039, +0.0023, -0.0005, -0.0006, +0.0020 and +0.0047R in the table's group order, using rounded committed values. It can improve or worsen results. Earlier Phase 01 wording calling it the pessimistic variant is not generally supported.

Earlier reports and artifacts are preserved; these corrections are recorded only here.

## 3. Verified mathematical contributions to the losses

### 3.1 Realized payoff imbalance

For a group with observed positive fraction `p`, average positive result `W`, and average loss magnitude `L`, expectancy is `p*W - (1-p)*L`. This is an accounting identity, not an explanation of why prices followed those paths. It prevents the mistaken inference that a displayed reward/risk ratio of at least two establishes positive expectancy.

| Group | Observed positive-P&L rate | Average win R | Average loss magnitude R | Descriptive break-even fraction `L/(W+L)` |
|---|---:|---:|---:|---:|
| Strict Trend 1H | 25.00% | 2.1334 | 1.0441 | 32.86% |
| Strict Trend 30m | 20.17% | 2.2081 | 1.0334 | 31.88% |
| Strict Trend 15m | 26.39% | 2.3669 | 1.0501 | 30.73% |
| Range 1H | 22.44% | 3.3203 | 1.0303 | 23.68% |
| Range 30m | 15.57% | 2.7342 | 1.0305 | 27.37% |
| Range 15m | 21.95% | 2.2593 | 1.0598 | 31.93% |

Every observed win fraction falls below its own realized-payoff break-even fraction. These are retrospective descriptions, not target win rates, forecasts or recommendations. Source: development-only headline trade results reconstructed from the frozen ledgers and v2 execution; the mean and profit factor reconcile with section 2.

### 3.2 Exact slippage and commission decomposition

Let `D_i = abs(ledgerEntry_i - ledgerStop_i)`, `c` be round-turn commission, `l` adverse slippage, and `I_stop` indicate a stop exit. At unchanged spread, fill convention and stored levels, v2's exit triggers do not depend on slippage or commission. Therefore:

`R_i(l,c) = R_i(0,0) - [l*(1 + I_stop,i) + c] / D_i`.

This holds for gap exits too. Each entry pays slippage once, each stop exit pays it once more, and each resolved trade pays commission once. For the matched $0.30-spread next-open scenarios, every trade retained its outcome and exit index, and the identity held within `1e-9 R`. Commission drag is `0.07 * mean(1/D)`, not `0.07 / mean(D)`; stop slippage also needs trade-level weighting.

| Group | $0.30 spread only expectancy R | Added slippage drag R | Added commission drag R | Headline expectancy R | Lightest next-open scenario R ($0.15, no slippage/commission) |
|---|---:|---:|---:|---:|---:|
| Strict Trend 1H | -0.198273 | 0.036818 | 0.014609 | -0.2497 | -0.1695 |
| Strict Trend 30m | -0.320947 | 0.042334 | 0.016351 | -0.3796 | -0.3116 |
| Strict Trend 15m | -0.091451 | 0.040681 | 0.016245 | -0.1484 | -0.0708 |
| Range 1H | +0.012188 | 0.047487 | 0.018909 | -0.0542 | +0.0882 |
| Range 30m | -0.364153 | 0.058291 | 0.021759 | -0.4442 | -0.3451 |
| Range 15m | -0.239475 | 0.065484 | 0.026233 | -0.3312 | -0.2111 |

**Verified:** slippage plus commission subtract approximately 0.0514-0.0917R per trade from the $0.30 spread-only results. They reverse Range 1H's small positive point estimate; they deepen an existing deficit in the other five groups. Range 1H's spread-only interval is [-0.2850, +0.3258]R, so the sign reversal is not evidence that a reliably profitable process was destroyed by costs.

Five groups are negative in every committed scenario, including both fill conventions at the lightest costs. This rules out "only the headline slippage/commission assumptions caused their negative estimates." It does **not** establish their zero-friction expectancy: no zero-spread scenario exists, and none was added.

### 3.3 Actual displayed risk and spread effects

Distances below are dollars **per ounce**, not account-level dollars at risk. They are calculated directly from development first-observed records.

| Group | Minimum D | Median D | Mean D | Harmonic mean D |
|---|---:|---:|---:|---:|
| Strict Trend 1H | 2.0147 | 5.4776 | 6.1874 | 4.7916 |
| Strict Trend 30m | 2.0449 | 5.0299 | 5.7453 | 4.2812 |
| Strict Trend 15m | 2.1944 | 4.6483 | 5.2278 | 4.3089 |
| Range 1H | 2.0037 | 3.8620 | 4.3491 | 3.7019 |
| Range 30m | 2.0131 | 3.2868 | 3.5627 | 3.2170 |
| Range 15m | 2.0126 | 2.5732 | 2.8561 | 2.6684 |

The source provides an independent sanity check: both engines require `spread <= 0.15 * risk`. At pinned spread 0.30 this implies risk at least 2.00 before any presentation rounding, inconsistent with a typical risk of 1.30. See `priceSetup` in [engine.ts](../../lib/signal/setups/engine.ts) and `trigger` in [range-engine.ts](../../lib/signal/setups/range-engine.ts).

Spread cannot be decomposed as a universal extra `spread/D` deduction from these results. For longs, a larger scenario spread worsens entry while fixed bid exit triggers stay unchanged. For shorts, entry remains at bid, but ask stop/target tests change; the exit time and outcome can change discontinuously. Ordinary short exits at a fixed ask level need not incur an additional price deduction when spread changes; the bid must reach a different level instead. Commission/slippage are already included in prices or net P&L and must not be subtracted twice.

All adjacent spread steps in the committed grid were checked at matched slippage, commission and fill convention: group expectancy never increased. This verifies the observed grid ordering, not a universal theorem about every path.

As Phase 04 correctly states, every scenario uses the **same cohort and levels selected at spread 0.30**. The grid does not re-run spread-dependent gates, geometry or busy-state selection. It cannot estimate the complete strategy's behavior at another spread. The $0.30 spread already influences displayed entries, stop buffers and targets; that construction is not itself proof of duplicate spread charging in v2's realized P&L.

### 3.4 Gap losses are real model contributions, not the main arithmetic deficit

Headline gap-exit counts are 5, 2, 2, 1, 1 and 1 in the group order above. All are stop losses beyond -1R except one favorable target gap in Strict Trend 15m. For stop gaps, the excess loss relative to the stored stop, holding the realized entry, slippage and commission fixed, is `(stop - bidOpen)/D` for longs or `(askOpen - stop)/D` for shorts.

Those excess-loss sums are respectively **2.5694, 0.7711, 0.7239, 0.3488, 0.5087 and 0.6286R**. Each is smaller than its group's absolute total loss. Thus gap-through-stop pricing contributes to losses, but removing just that arithmetic excess would not reverse any headline total. This is an accounting decomposition of the existing trades, not an alternative execution run. Missing intrabar paths and the realism of individual fills remain separate questions.

## 4. Simulation and statistical limitations

### Accounting and execution

- **The earlier accounting defects are not the active v2 rules.** Phase 02 v1 omitted commission, filled gap exits at stored levels, dropped next-open entries beyond levels, and mishandled some boundary/unresolved states. Source and hand-calculated tests verify v2's corrections. Citing the v1 bugs alone as causes of v2's negative results would be unsupported.
- **Displayed R differs from actual fill-to-stop risk.** The denominator stays frozen even when entry gaps or scenario costs change. Production's mirrored short entry is `triggerBid - 0.30`; v2 sells at the actual modeled bid minus slippage. Consequently a normal short stop can lose less than one displayed R. This is documented normalization, not evidence of missing commission or an arithmetic sign error. Profit factor is calculated from R, not from constant-ounce dollar profits; total R and drawdown are not account returns.
- **Intrabar sequencing is unknown.** Where the open lies between levels and both are reached in the exit bar, stop-first is conservative. Direct inspection of headline exit bars found 1/2/0 such ties for Strict Trend 1H/30m/15m and 0/0/1 for Range. Their actual order is unavailable. No target-first outcomes were calculated. Counts do not measure the full bias from absent tick paths.
- **Fill realism is unverified.** The ledger first observes a setup at next-bar open plus one second, while next-open execution uses that bar's exact open. Trigger-close is also an idealization. Adverse fixed slippage cannot establish actual latency, executable liquidity, partial fills, stop slippage or favorable limit-gap improvement. The tests prove the stipulated behavior, not broker fills.
- **The sample is a collection of setups, not an executable portfolio.** All eligible records are simulated independently. Production's verdict/active selection, capital availability, simultaneous exposure and order handling are not simulated. Busy-state selection remains inherited from the production bid-tracking engine even though v2 reprices short exits on ask; the cohort is not rebuilt around v2 position states. Its effect on the result is unquantified.
- **Repainting safeguards address specific historical biases.** First-observed sampling excludes closure-delayed and retrospective records; pinned spread prevents later repricing. The production behaviors documented in Phase 01 remain relevant to product equivalence, but do not by themselves explain this protected sample's losses. Phase 01 found no look-ahead in its tested comparisons; that is evidence about tested paths, not a proof covering every product component.

Evidence: [execution.mts](../../research/src/execution.mts), [execution2.mts](../../research/src/execution2.mts), [ledger.mts](../../research/src/ledger.mts), [feed.mts](../../research/src/feed.mts), [research-evaluation.test.mts](../../tests/research-evaluation.test.mts), and Phase 01 sections 1/3.

### Inference and data

- **Pointwise intervals have limited coverage.** The 2,000-repetition bootstrap resamples occupied trigger weeks, treating weeks as independent/exchangeable. There are 170/89/45 occupied weeks for Strict Trend and 131/88/33 for Range. It retains within-week clustering, but does not establish independence across weeks, accommodate all cross-week holding overlap, or quantify regime shifts. A fixed seed makes output repeatable, not certain.
- **Wilson intervals do not incorporate clustering.** Their binomial independence assumption is stronger than the reason given for using clustered expectancy intervals. Interpret the win-rate intervals cautiously; they may be too narrow under dependence.
- **The six 95% intervals are not simultaneous 95% guarantees.** Describing all 48 scenarios without selecting one does not require treating them as 48 independent experiments. It also does not eliminate multiplicity concerns for inferential claims across six groups or an unknown prior development history. Phase 04's negative/inconclusive labels are valid descriptions of the reported pointwise intervals, not family-wise proof.
- **Small samples and unequal histories limit comparisons.** Headline setups span roughly December 2009-March 2024 on 1H, June/September 2018-April/May 2024 on 30m, and September 2022-April/May 2024 on 15m. Forty-one Range 15m observations and 33 occupied weeks offer little precision. Thirty resolved trades is a protocol reporting threshold, not evidence that a many-rule system has been validated. No groups are pooled here.
- **There is no development evidence for 1m/5m.** Their available histories fall entirely after the common cut. Neither chart's historical outcomes were computed in Phase 03 or this review, and the six evaluated groups cannot establish their behavior.
- **Overlap measures are partial.** The reproduced shares are 18.5%/15.3% for Strict Trend and 8.2%/7.3% for Range. `overlapShare` starts its interval at the trigger bar's open, not the modeled next-open entry, and dates exits at bar close. It measures approximate same-side overlap on adjacent charts; it misses other cross-chart/cross-engine dependencies and is not an exposure measure.
- **Data and cost uncertainty are outside the intervals.** This is one demo feed, with no verified development-period bid/ask tick and execution series, no calibrated account commission/slippage or financing, and no verified historical calendar. All development observations predate the calendar's 2026 coverage, so Strict Trend's news exclusion was inactive throughout this evaluation. Range lacks that gate in source. The effect is unknown; no claim that news caused losses is justified.
- **The timestamp model is not externally complete.** The committed weekly-open validation matches 869/872 tested opens; two March 2012 weeks remain unresolved. The research uses its historical offset model, not the production bridge's current-offset behavior. No evidence here isolates a loss contribution from those two weeks.
- **The reserve is not pristine.** Phase 02 section 8.2 discloses earlier price inspection, accounting diagnostics and uncertain exposure from older project research. The recorded freeze flags and hashes establish declared provenance and preserved contents, not an independently authenticated history of every prior analysis. Phase 05 did not compute reserve outcomes or reopen that research.
- **Committed summaries are not a complete independent reproduction package.** The local raw history is available and matches the frozen hashes, but is intentionally git-ignored; trade-level v2 results are reconstructed rather than committed. A reader without that history can verify summaries/ledger arithmetic and code, but cannot independently reconstruct market-path outcomes from GitHub alone.

Evidence: [stats.mts](../../research/src/stats.mts), [evaluation.mts](../../research/src/evaluation.mts), [data-audit.json](../../research/reports/data-audit.json), [timezone-validation.json](../../research/reports/timezone-validation.json), [baseline.json](../../research/reports/baseline.json), [oos-seal.json](../../research/reports/oos-seal.json), [calendar.ts](../../lib/signal/calendar.ts), and [Phase 02](phase-02-report.md), sections 6/8.

## 5. Book-to-implementation discrepancies

The five local PDFs were searched and their relevant complete pages read; representative pages/figures were also rendered and visually inspected. Page references below are **one-based PDF pages**, with printed pages supplied where useful. The review concerns the cited principles, not a claim to have exhaustively audited every statement in five books. Book descriptions are paraphrased.

| Book principle and location | Current implementation and verified discrepancy | Causal status |
|---|---|---|
| **Murphy**, chapter 6, PDF 140-143, Figures 6.6-6.7: flags have parallel countertrend boundaries; volume contracts during formation and expands at breakout; the pole is measured from the preceding original breakout. | `detectors.ts::flag` uses a 3-15-bar envelope, pole at most 12 bars, height at least 3 ATR and 60% advancing bars. No parallel-line, slope or volume test exists. The pole starts at a local low and the target projects from `flagHigh`. The 50% cap is a coding restriction informed by general retracement discussion, not a complete flag definition. | Different pattern population and geometry are verified. Their effect on expectancy is unisolated. |
| **Murphy**, chapter 4, PDF 71: support significance includes time spent, volume and recency. | `range-engine.ts` uses 60-bar pivot clusters, numeric tolerance/touch/width rules and a weighted confidence checklist. These do not implement the complete contextual discussion. Candle inputs contain OHLC/time, not volume. | A mechanical adaptation, not a tested replication; confidence points are not probabilities. |
| **Lien**, chapter 9, PDF 148-150 (printed 132-134): false-breakout sequence uses daily 20-high, two-day-low and three-day windows; price penetration enters; trailing or twice-risk exit alternatives are described. | `falseBreakout` substitutes intraday bars, requires a closing retake, adds intermediate-high/low restrictions and buffered stops. Selecting the fixed exit alternative is supported, but `priceSetup` actually sets `target = fill + 2*risk + spread`, rather than exactly 2R. | Adaptation and added conditions verified; loss attribution unknown. |
| **Lien**, chapter 9, PDF 154-155 (printed 138-139): daily SMA stack, five-candle wait, formation-day stop and exit when the order breaks. | `perfectOrder` preserves stack periods and waiting count in bars, but uses intraday horizons, buffered stops and a fixed target instead of the order-break exit. It accounts for 140/224, 78/119 and 43/72 Strict Trend development records on 1H/30m/15m. | Material exit substitution affecting much of the cohort; no comparison establishes whether it helped or harmed. |
| **Lien**, chapter 8, PDF 115, Table 8.2 (printed 99): profile the environment on daily or longer charts even for intraday trading; ADX below 20/above 25 distinguishes weak/strong trend contexts. | Direction charts for evaluated setups are 1H/4H. Trade ADX 22, three-bar higher-chart rise, EMA-side/stretch tests, time exclusions and spread/risk limit form a developer-defined combination. Range uses its separate weaker direction check and confidence threshold. | Context and rule composition differ; no causal ablation exists. |
| **Davey**, PDF 63-64, 68-69, 117, 143, 183 (printed 49-50, 54-55, 103, 129, 169): separate development/testing, account for costs, avoid repeated data-driven selection, examine simulation uncertainty and incubation. | Phases 02/03 add freezes, a reserve, costs and uncertainty summaries. They do not establish clean external validation, broker-calibrated costs, portfolio risk or unchanged forward incubation. Week-bootstrap confidence intervals are not Davey's capital/drawdown Monte Carlo analysis. | Validation remains incomplete; missing validation does not mechanically cause negative sample P&L. |
| **Donnelly**, PDF 27, 112-113 and 262-263: combine forms of analysis; use technicals primarily for tactics/risk rather than sufficient standalone forecasts; distinguish capital and position risk. | The evaluated ledger is generated by technical patterns and gates; it contains no implementation of the broader discretionary synthesis or capital/position-sizing framework. A calendar exclusion is not that synthesis, and is inactive here anyway. | The engine header's reference to Donnelly does not make this a replication of his approach. Missing context is a hypothesis, not a demonstrated loss cause. |
| **Douglas**, PDF 112, 116, 126 and 195: probabilistic thinking, consistent execution and uncertainty of individual outcomes are psychological principles. | Frozen deterministic rules embody repeatability, but do not prove an edge. The simulation contains no human emotional decisions. His independence/random-outcome language cannot establish statistical independence of overlapping XAUUSD setups; the 20-trade discipline exercise is not a profitability-validation threshold. | Psychology cannot explain these deterministic losses without evidence of human intervention; none is modeled. |

Source implementation: [detectors.ts](../../lib/signal/setups/detectors.ts), [engine.ts](../../lib/signal/setups/engine.ts), [range-engine.ts](../../lib/signal/setups/range-engine.ts), [types.ts](../../lib/types.ts) and the protocol/evaluation files cited above. These observations document existing rules; they propose no replacements.

### Corrections to earlier book provenance claims

- Phase 01's blanket statement that the books' pattern rules are daily-only is too broad. **Murphy explicitly discusses application across time dimensions, including intraday, on PDF page 30.** Lien's cited examples and environmental-context guidance do provide specific daily references. Neither statement supplies empirical validation of this exact XAUUSD intraday code.
- Phase 01 labels the ADX 25 direction threshold and every Range number as developer-defined. **Lien's Table 8.2 explicitly contains ADX >25 and <20.** The threshold values have book precedent; their particular chart assignment, combinations and other numeric gates remain adaptations. This distinction matters when assessing fidelity.
- Phase 01's "Davey gives no fixed minimum" omits his **rough guide of 30-100 trades per strategy rule**, PDF 69/printed 55. It is a heuristic, not a universal sufficiency theorem; the v2 minimum of 30 total resolved trades should not be represented as Davey validation.

### Local book source index

These PDFs are local reference inputs, not tracked deliverables; they were not added to Git. Hashes identify the exact editions/files reviewed.

| Reference | Local file | SHA-256 |
|---|---|---|
| Murphy | [Technical Analysis of the Financial Markets](<../../pdf books/Technical_Analysis_of_the_Financial_Market_-_John_J_Murphy.pdf>) | `46825932011e6fe6e63daf02ae0b4a72ed601af26d1d28646b28ea56a0b93a7f` |
| Lien | [Day Trading and Swing Trading the Currency Market](<../../pdf books/Day_trading_and_swing_trading_the_currency_market_-_Kathy_Lien.pdf>) | `b86d2de2248896196f4dcbfaa0f908d10e40736a9622119b9f44a0f04df0d974` |
| Davey | [Building Winning Algorithmic Trading Systems](<../../pdf books/Building_Winning_Algorithmic_Trading_Systems_-_Kevin_J_Davey.pdf>) | `ccf1c0548049b9646a5fadd6ceed5be397f98129982b9e32d5d1b9961a02f8b8` |
| Donnelly | [The Art of Currency Trading](<../../pdf books/The_Art_of_Currency_Trading_-_Brent_Donnelly.pdf>) | `954e25b50c22e78cea2a2ccdc5eb7b5606b1d730aab659c53a3a59ca3a2d741e` |
| Douglas | [Trading in the Zone](<../../pdf books/Trading_in_the_zone_-_Mark_Dagrous.pdf>) (local filename misspells the author) | `cf5cee23d8cb1fde5f4dedbe20a1ea279b2413b857974ca4839a9ea50e73d937` |

## 6. Unconfirmed hypotheses and missing evidence

| Explanation | What supports its plausibility | What prevents a reliable causal conclusion |
|---|---|---|
| Intraday translation or gold-specific behavior weakens the original patterns. | Time horizon/instrument adaptations in section 5. | No controlled original-versus-adapted comparison or independently validated replication. A negative adapted sample does not demonstrate failure of the source principle. |
| Changed flag geometry or perfect-order exits reduce payoff quality. | Verified omissions/substitution; perfect-order is a large part of the cohort. | No isolated comparison. Several changes coexist, and restoring a book detail is not established to improve anything. |
| Extra gates select late or otherwise unfavorable setups. | ADX, EMA, session and spread constraints change eligibility. | No predeclared component attribution; rule inspection alone does not show adverse selection or its size. |
| Missing historical news context accounts for losses. | Calendar coverage is absent for the full development period. | No verified event timestamps or event-conditioned attribution. News may affect both wins and losses. |
| Demo-feed prices or unrealistic execution dominate the result. | Bid-only bars, assumed ask/spread, uncertain intrabar fills and gaps. | No independent same-period executable price/quote/fill evidence; neither magnitude nor net direction is established. |
| Chance, regime dependence or prior selection explains apparent performance. | Sparse dependent observations, different periods, development exposure and incomplete prior-search history. | No reliable independent confirmation, full search log or model-error distribution. Three negative pointwise intervals weigh against a zero mean only under the stated sampling assumptions. |
| Discretion, discipline or psychological mistakes caused losses. | The books discuss these issues in human trading. | The replay is deterministic and contains no human execution behavior. This is unsupported as an explanation for its recorded losses. |

The available evidence establishes **what lost under the frozen simulation and exactly how specified costs contributed**. It does not identify a unique economic cause, estimate zero-friction strategy performance, measure the benefit of greater book fidelity, establish real execution/account returns, or answer anything about sealed-reserve outcomes. Those questions remain unanswered, rather than reasons to change rules during this review.

## 7. Validation and Phase 05 closeout

| Check | Result |
|---|---|
| Development-only reproduction | All 288 existing scenario summaries and six headline summaries matched exactly; original overlap values matched. No evaluation artifact was rewritten. |
| Independent arithmetic checks | Mean/PF reconciled with raw trade R; matched slippage/commission identities passed within `1e-9 R`; ledger risk, gap-excess and tie counts derived without changed strategy/execution rules. |
| `npm run typecheck` | Passed. |
| `npm test` | 130 passed, 0 failed, 0 skipped; includes golden snapshot, accounting examples, isolation, frozen source/artifact/data hashes, all ten ledger chains and boundary tests. Boundary outcome tests use synthetic bars, not real reserve outcomes. |
| Scope and preservation | Only this report is the Phase 05 repository addition. Existing source, frozen research files and pre-existing user modifications are preserved. |
| Report checks | Relative source links checked locally; numeric tables checked against the reproduced results; `git diff --check` passed before commit. |

The unchanged `evaluation.json` SHA-256 is `197c749501ea2d305fd03b801ae25575e9c030c99cbecfc55090b7e151bc196b`. Frozen protocol-v2 hash: `3b868520e3f09387b4dc1f72a954279ae2c8a19c7fd9007b72e7af1a0301d68c`.

The only deliverable for commit is `docs/research/phase-05-root-cause-report.md`. No raw market data, book PDFs, credentials, temporary analysis files or unrelated modifications belong in that commit. No deployment, optimization, new trading rule or reserve evaluation is part of Phase 05.

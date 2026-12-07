# Phase 18.1 — Fictional educational simulation

## Fixed protocol, recorded before calculation

All 24 cards are fictional, independent hypothetical trade records with an arbitrary starting price label of 100. A win card ends at 101 (+1.0 abstract unit gross); a loss card ends at 99.4 (−0.6 abstract unit gross). These are toy price paths, not XAUUSD prices or a method for choosing a trade. The **predetermined win positions** (zero-based) are 0, 3, 7, 8, 14, 15, 17, 19, 22, 23; the other 14 cards are losses. Preserve the listed order. There is no position size, account balance, or actionable entry/exit rule.

Primary modeled friction is 0.10 abstract unit per card, deducted once from each gross result. Compare gross (0 friction) and two predeclared hypothetical execution assumptions (0.10 and 0.20 friction); these are not estimates of real costs or a search for a favorable setting. Compute n, win fraction, profit factor (positive result sum / absolute negative result sum), arithmetic mean per card, total, and maximum peak-to-trough fall of cumulative card results. Also report longest losing run. The first 8 cards form a predetermined small-sample illustration; compare their win rate/mean and Wilson 95% interval against all 24.

Uncertainty: use the existing `wilson` function for 95% win-fraction intervals and `clusterBootstrap` with each toy card as its own cluster, 2,000 draws, seed 1801, for a percentile 95% interval of the mean. This assumes independent toy cards. Separately shuffle the **same fixed 24 net outcomes** 2,000 times with existing seeded `mulberry32(1802)`; report median and 2.5/97.5 percentiles of maximum drawdown and longest losing run. This permutation changes order only, not win count or total. Do not search over cards, costs or seeds after results.

These calculations are educational arithmetic, not a strategy evaluation, real-world performance estimate or financial guidance. The exposed reserve and all historical data remain excluded.

## Results

One fixed calculation used the existing `mean`, `profitFactor`, `maxDrawdown`, `wilson`, `clusterBootstrap`, `mulberry32` and `quantile` utilities in `research/src/stats.mts`. No historical data, strategy engine or app code was read or changed.

| Fictional friction per card | Cards | Wins / win rate | Profit factor | Mean per card | Total | Max sum drawdown | Longest loss run |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0 (gross) | 24 | 10 / 41.7% | 1.190 | +0.0667 | +1.6 | 3.0 | 5 |
| 0.10 (primary net) | 24 | 10 / 41.7% | 0.918 | −0.0333 | −0.8 | 4.3 | 5 |
| 0.20 (alternate net) | 24 | 10 / 41.7% | 0.714 | −0.1333 | −3.2 | 5.6 | 5 |

Gross-to-primary-net difference is exactly 24 × 0.10 = **2.4** abstract units. Cost changes neither the positive/negative classification nor the number of cards in this toy example, but reverses the sign of the total and lowers the profit factor. The first predetermined 8 cards had 3 wins (37.5%), net mean −0.10, total −0.8, PF 0.771 and max drawdown 2.6; the full 24 had 41.7% wins and net mean −0.0333. The Wilson 95% win-fraction intervals are **13.7–69.4%** (n=8) and **24.5–61.2%** (n=24). The seeded card-bootstrap 95% mean intervals are **[−0.70, +0.50]** and **[−0.3667, +0.30]** abstract units per card, respectively; both include zero.

The original ordered net path had a **5-card losing streak** and max drawdown **4.3**. Across 2,000 seeded reshuffles of the *same* 24 net outcomes, median max drawdown was **4.0**, with a 2.5–97.5 percentile range **2.3–6.4**; median longest losing streak was **4**, with range **3–8**. Counts, win fraction, mean and total are invariant under reshuffling. The ranges describe order sensitivity conditional on this invented multiset, not a forecast or confidence interval for future outcomes.

**Interpretation:** In this invented arithmetic, modeled friction is enough to turn a positive gross total negative, and sequence alone changes the experienced peak-to-trough path. A short prefix has a wider win-fraction interval than all 24 cards. The bootstrap assumes independent toy cards; real observations may cluster or overlap. There is no bid/ask history, gap model, fill probability, market impact, real account drawdown, source-vintage issue or measured real-world execution. The 0.10/0.20 numbers are abstract study settings, not recommended costs. No profitability or predictive claim follows.

The vault's [[Transaction Costs]] note distinguishes explicit, implicit and missed-opportunity costs (Harris, *Trading and Exchanges*, 2002 draft, ch. 21, pdf pp. 82–84); this toy deduction represents only a fixed aggregate friction. [[Sample Size]] records Aronson's sampling-variability examples (*Evidence-Based Technical Analysis*, 2007, ch. 4, pp. 173–186). [[Confidence Interval]] distinguishes an estimate interval from a future-value prediction (Aronson 2007 ch. 5 pp. 245–250; Hyndman & Athanasopoulos, *Forecasting: Principles and Practice*, 2nd ed., 2018, §§1.7, 3.5). [[Historical Simulation Integrity]] cautions that hypothetical fills are not broker execution (Davey 2014 ch. 11 pp. 99–101). These methodological notes support the interpretation, not any market claim.

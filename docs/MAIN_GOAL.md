# Main goal

Two tracks, kept apart:

1. **Live forward signals (active scope since 2026-12-08).** The dashboard shows the live setup engine (`lib/signal/live/`, rules in [[STRATEGY_RULES]]): all eight timeframes, locked Entry / SL / TP with R:R >= 2, WAIT on chop, high spread, the Asian scalp block and news windows. Telegram / FCM alerts send each locked setup once (by lock id `tf:type:side:barTime`). The rules are an untested hypothesis: no edge is claimed, every call is labelled analytics, not advice, and "Setup Score" is a checklist score, not a win rate. No backtesting UI.
2. **Offline, historical, descriptive research on XAUUSD, plus educational paper simulation.** Research integrity is unchanged: the frozen, hash-pinned sources (`research/src/dataset.mts` SOURCE_FILES) are never edited; live work is built beside them.

Map: [[INDEX]].

- Understand what the frozen simulations show and why ([[phase-05-root-cause-report]]).
- Answer open questions with predeclared, scientifically controlled methods ([[phase-06-plan]]).
- Report verified findings separately from hypotheses and evidence gaps.

Out of scope: automated order execution (live trading), parameter optimization on research data, deployment without an explicit request, sealed-reserve evaluation, and any claim of edge for the live rules before a predeclared out-of-sample evaluation.

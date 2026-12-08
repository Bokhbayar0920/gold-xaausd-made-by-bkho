# Next task

User decisions 2026-12-08: the integrity guard is fixed; FRED/ALFRED stays `withheld-terms` (`FRED_TERMS_CLEARED = false`); FX (EURUSD/GBPUSD/USDJPY) clock research is PAUSED; VPS unchanged. Deep Research Engine P1-P4 are done (`docs/research/deep-research-engine-architecture.md` sections 9-14; report `research/reports/deep-p4-historical-snapshots.json`). No next phase is approved. Open for the user: any hypothesis (each needs its own predeclared task and explicit backtest authorization; the development data has already been used by five prior families and the reserve is exposed, so a new idea needs fresh data), the FRED path (written permission, primary sources, accept the risk, or drop macro inputs), more data sources (CFTC history needs verified release dates), the VPS plan (section 13), widening the isolation allowlist so research may call the live indicator modules (not done; parity tests cover the formulas).

Codex: validate the scan (`lib/signal/live/scanner.ts`, `/api/signal/scan`, `ScanPanel`): ENTER_NOW only from locked engine setups (R:R >= 2, not late), UPCOMING never locks or alerts and its projected R:R >= 2, NO_TRADE on chop / spread / news / session / backup data, Free payload carries no price; legacy cards gone; then a browser check of the dashboard in EN and MN. Still not authorized: deployment, simulation/backtest of live or scanner rules, track-record migration.

Codex: validate the live dashboard and alert wiring: badge never labels Yahoo as live; matrix/card/chart lines follow the selected timeframe and clear on WAIT; alerts only from `lib/signal/live` with RR>=2, once per lock id (cron + owner dispatch, `alert_log` claim); Free preview has no levels. Then a browser check of the dashboard. Still not authorized: deployment, simulation/backtest of the live rules, migrating the public track record table.

Codex: independently validate the live setup engine (`lib/signal/live/`, `lib/data-source.ts`, `lib/server/live-quote.ts`, quote/candles/signal wiring, `tests/live-*.test.mts`). Check no repaint (closed bars only), lock behavior, RR>=2 on rounded levels, WAIT on chop/high spread, free-tier redaction of `live`. Not authorized yet: alerts/track record from the live engine, deployment, or any simulation; an out-of-sample evaluation would need a predeclared protocol first.

Unified dashboard presentation verified locally. No new feature or research phase approved. Full accessibility/device testing, runtime reduced-motion emulation, paid states and forced error scenarios remain unverified. Preserve all existing source/research safeguards; no deployment authorized.

Dashboard chart presentation verified; no new research phase. Native fullscreen success on a supporting standalone browser, forced network/empty states and broader device testing remain unverified. No deployment authorized; preserve all research restrictions.

Presentation redesign verified locally; no additional phase started. Preserve all existing data-admission and reserve restrictions. Device performance, full accessibility testing and runtime unavailable-artifact simulation were not completed in this visual task. No deployment authorized.

Phase 18.1 fictional educational simulation is complete; no later task is approved. Its gross/net sign change, wider small-sample intervals and order-dependent drawdown are arithmetic on invented cards, not XAUUSD or predictive evidence. Preserve the blocked independent-source admission and EXPOSED reserve exclusion. No commit, push or deploy authorized here.

Applied reasoning and Phases 14.1–15.1 are checkpointed. No matched-input gain or regression was demonstrated. Independent-data admission remains BLOCKED; preserve the EXPOSED reserve and all source limits. No later task approved.

Phase 15.1 matched-input educational comparison found no measured before/after gain or regression in two previously examined cases; both prior final judgments were already correct. Do not compare a pre-reveal human hypothesis with post-reveal code as if inputs matched. Preserve non-blind, data-admission and EXPOSED reserve limits. No later task approved here.

Phase 14.1 educational reasoning checks are implemented and synthetically validated (7/7 tests; typecheck pass). This is a measurement/process improvement only, not predictive evidence. Preserve non-blind historical limitations, source admission block and EXPOSED reserve status. No later task is approved here; do not commit, push or deploy without request.

The bounded applied reasoning exercise is complete: 4 correct, 2 incorrect and 1 inconclusive non-trading claims on the previously studied December 2019 guarded replay. Treat results as non-blind measurement practice, not independent validation or predictive performance. Preserve exposed-reserve and source-admission limits. No later work is approved here.

Phase 13.2 comparison checkpoint is complete. Descriptive context improved; frozen simulation and outcome evidence did not change. Independent-source admission remains blocked and the exposed reserve stays excluded. No later task is approved.

Phase 13.1 artifact comparison is complete. Frozen Phase 03 outcome values and simulation modules remain unchanged; current full-period recalculation is unavailable via the approved H1-only guard. Later context work is descriptive, with no demonstrated outcome improvement or regression. Preserve the EXPOSED reserve exclusion and blocked independent-source admission. No later task is approved here.

Phase 12.3 closes independent-source admission as BLOCKED. Resume only after upstream identity/rights, instrument/quote and UTC provenance, file hash, and genuinely unexamined-period exposure are documented under the existing Phase 12.1 protocol. Exclude the exposed reserve.

Phase 12.2 source admission is blocked on anonymized upstream broker, unverified redistribution rights and source timestamp conversion. Sepaul's declared CC BY 4.0, bid/UTC schema and checksums do not satisfy the full Phase 12.1 provenance gate. Obtain documented upstream authority and feed metadata before any price-row inspection; do not claim the overlapping period is independent. No later data study is approved.

Phase 12.1 independent-data admission is blocked: no separate permitted XAUUSD source or local MT5 terminal/module was available. The prespecified protocol is recorded; future work may use a separately identified broker/provider export only after license, symbol, quote-side and timestamp provenance are verified. Keep the exposed reserve excluded and prior exposure uncertain. No later data study is approved here.

Phase 11.2 evaluation checkpoint reviewed; no later task approved. Preserve the non-blind and exposed-reserve limits; information completeness is not predictive performance.

Phase 11.1 descriptive context evaluation is complete; no later task is approved. The five-checkpoint comparison documents coverage and staleness only, with prior exposure, source-time uncertainty and EXPOSED reserve status preserved. Do not interpret the 13-slot completeness percentage as predictive improvement or market causation. No commit, push or deploy was authorized for Phase 11.1.

Phase 10.3 source checkpoint is ready; no later task is approved. Preserve the guarded development-only replay, chronological source availability, non-blind case-study limitation, and EXPOSED reserve status. The journal remains session-local and operating-system Markdown download is unverified in headless Edge. See Git history for checkpoint outcome; no deployment is authorized.

Phase 10.2 five-checkpoint educational exercise and annotated journal export are complete; no later task is approved. Prior exposure to December 2019 prevents blind or independent-validation claims. Preserve the as-of source boundaries, the exposed-reserve limitation, and the development-only artifact guard. The journal report and vault lesson add descriptive process findings only. Do not commit, push or deploy without a later request.

Phase 10.1 educational journal is implemented and locally validated, pending review. No later task is approved. Journal notes remain in one browser tab session and must be exported before that session ends; only notes available by the current replay clock appear or export. The approved artifact guard and historical availability rules remain unchanged. Do not commit, push or deploy Phase 10.1 until reviewed.

Phase 09.3 browser verification passed after the demonstrated server path fix. Phase 09.1–09.3 historical research reached a source-only checkpoint; no later task is approved. Preserve the ignored development artifact guard and source availability boundaries. The exposed reserve is not a pristine holdout, and ignored local datasets are required for interactive replay; without them the interface must show unavailable.

Phase 09.2 interactive educational replay is implemented and locally validated, pending review. No later task is approved. The server route must retain the hash-pinned development artifact guard and source checks, and return only bounded presentation data for each as-of step. Keep ignored datasets server-side; do not access sealed or mixed raw files. No Phase 09.2 commit, push or deploy has been made.

Phase 09.1 historical research interface is implemented and locally validated, pending user review. No subsequent task is approved. Keep the fixed educational page separate from live analytics; preserve source availability gates, explicit missing states and the exposed-reserve limitation. Do not use sealed or mixed raw files. No commit, push or deploy was made for Phase 09.1.

Phase 08.11 consolidated checkpoint validated the completed Phase 08.4–08.10 educational context work. No next task is approved. The reserve remains exposed and no longer pristine. Future research must use verified development-only artifacts and the hash-pinned H1 prefix; never open mixed raw files. Preserve all ALFRED/Fed/CFTC availability gates and source limits. The integrated context improves descriptive coverage over Phase F.1 but does not establish causal attribution or predictive improvement. The CFTC integration still admits only five verified December 2019 reports; other weeks remain excluded until actual release histories and revisions are verified.

Phase F.1 educational case study is complete.

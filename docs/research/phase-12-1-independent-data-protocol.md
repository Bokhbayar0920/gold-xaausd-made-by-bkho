# Phase 12.1 — Independent historical data protocol

Recorded before inspecting any candidate market outcomes.

## Candidate and admission rules

Seek a no-cost historical XAUUSD bid/ask or documented mid-price series from an independently identified MT5 broker or historical provider. Prefer a bounded period outside the project's documented 2009–2024 development analysis and December 2019 case, while excluding the previously exposed reserve entirely. A different file from the same already examined feed is not independent. Prior human exposure to any candidate period must be disclosed; if unknown, call it uncertain rather than blind.

Before reading price rows, establish provider identity, license/permitted educational use, instrument contract and quote convention, timezone and timestamp semantics, bar completion rule, feed/extraction vintage, and whether the source can be isolated from mixed or sealed files. Record original file hash and a development-only guard rule. If provenance or permission cannot be verified, stop.

Only after admission, check chronological order, duplicates, expected cadence with scheduled closures separately identified, OHLC validity, missing bars, spread/ask coverage, and source revisions. Compare metadata and timestamp rules with existing `feed`, `time`, `replay` and market-context interfaces; do not change an engine. Report counts and gaps before any contextual interpretation. Do not calculate strategies, signals, or predictive performance. A candidate that cannot meet the guard and provenance checks remains unavailable.

## Status

No candidate was admitted; **0 new observations** and **0 replay-eligible observations**. Local read-only environment checks found no `MetaTrader5` Python module and no running `terminal64`/`terminal` process. Existing project provenance identifies the only documented XAUUSD feed as MetaQuotes-Demo, already examined; its mixed raw history and exposed reserve were not opened. No separate provider artifact with verified identity, permitted use, quote convention and timestamp basis was available. Therefore instrument identity, chronology, completeness and quote conventions for a genuinely new dataset remain unverified. Prior exposure to a future candidate period is unknown and must be recorded before any independent claim.

Best supported next path: obtain a separately identified broker's permitted, no-cost MT5 historical export (or a provider file with explicit educational-use terms) and capture broker/server, symbol specification, quote-side, UTC/timezone mapping, extraction date and license before any price-row inspection. The [official MT5 Python bar documentation](https://www.mql5.com/en/docs/python_metatrader5/mt5copyratesfrom_py) describes bar-open timestamps and chart-history limits; [symbol_info documentation](https://www.mql5.com/en/docs/python_metatrader5/mt5symbolinfo_py) exposes symbol properties such as point, digits and spread. Neither establishes this machine's broker permissions or resolves broker-specific historical timestamp ambiguity. Keep such a source ignored and isolated from the exposed reserve, then apply the admission checks above. No replay was run and no outcome was inspected in this phase.

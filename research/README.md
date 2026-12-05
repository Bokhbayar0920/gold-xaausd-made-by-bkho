# research/: offline historical research and paper-simulation environment (Phase 01)

Everything here is **offline, read-only and separate from the product**. It exists so that Phase 02 can test
the three book-based setups (flag, false breakout, perfect order) and the range bounce on real history without
touching production signals, Premium alerts, the database or any order.

## Isolation contract (enforced by `tests/research-isolation.test.mts`)

| Rule | How it is enforced |
|---|---|
| Nothing the app ships imports `research/` | test walks `app/ lib/ components/ hooks/ relay/ supabase/ scripts/` and the root configs |
| Research imports only `node:fs`, `node:url`, `node:path`, itself, and four pure signal modules (`lib/candles.ts`, `lib/types.ts`, `lib/signal/setups/engine.ts`, `range-engine.ts`) | import allowlist; the transitive closure of those modules is checked too: no `lib/server`, alerts, Supabase, Firebase, Telegram, `fetch`, `process.env` |
| No network, no process spawn, no credentials, no order code | forbidden-capability scan of `research/src` (comments stripped) |
| Writes only under `research/reports/` | every write call must name `REPORTS` |
| The MT5 fetch tool is read-only | scan: no `order_*`, `positions_*`, `history_*`, login or balance access; the only account field read is the server **name** |
| Raw data never reaches git | `research/data/` is in `.gitignore`; `research/reports/` is committed |
| Production constants copied, not imported, are checked against their source | `PRODUCTION_BARS` vs `MT5_BARS` in `lib/server/mt5.ts` |

It never changes a rule, a parameter or a filter of the production engines: it **calls them as they are**
(`scanTimeframe`, `scanRangeTimeframe`) on data shaped like the live feed.

## Layout

```
research/
  tools/fetch_mt5_history.py   read-only copy of the broker history from the local MT5 terminal -> data/raw (gitignored)
  tools/audit_data.py          data-quality audit -> reports/data-audit.json
  src/time.mts                 broker server clock -> UTC for historical bars (validated model, 99.7% of weekly opens)
  src/feed.mts                 loads data/raw; sliceAt(now) = what the live feed would hold at `now`, never the future
  src/audits.mts               look-ahead, repainting, spread sensitivity, cost accounting, fill assumption, offset exposure
  src/run-phase01.mts          runs the audits -> reports/implementation-audit.json
  src/sample-sizes.mts         counts distinct setups on the whole history (no outcomes) -> reports/sample-sizes.json
  reports/                     machine-readable results (committed); the written report is docs/research/phase-01-report.md
  data/raw/                    NOT in git
```

## Run it

MetaTrader 5 must be running and logged in (the fetch only reads from it).

```bash
python -I research/tools/fetch_mt5_history.py            # about 1 minute; writes research/data/raw/
python -I research/tools/audit_data.py                   # data-audit.json
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-phase01.mts      # about 8 minutes
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/sample-sizes.mts     # about 30 minutes
npm test                                                  # includes the research isolation, time and audit-tool tests
```

`--quick` on `run-phase01.mts` shrinks every sample for a smoke run (writes `implementation-audit.quick.json`; do not commit it).

## Rules for Phase 02 and later (from Kevin Davey, *Building Winning Algorithmic Trading Systems*)

1. Costs are part of every test, never "added later": use an explicit spread **grid**, not the bar `spread` field (see the report: it is not a consistent cost series).
2. Reserve out-of-sample data **before** looking at results (Davey: 10-20% of the data, most recent) and do not touch it until the design is frozen; every look "burns" it.
3. Walk-forward, then Monte Carlo, then incubation, in that order.
4. No parameter optimisation in Phase 01 or 02 unless the parameter is declared and the test is walk-forward.
5. Do not use `setup_signals` / the public track record as validation data: it is a backfilled log (see the report).

## Phase 02 additions (docs/research/phase-02-report.md)

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/freeze.mts          # write-once: oos-seal.json, baseline.json
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/tz-validation.mts   # timezone-validation.json
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/build-ledger.mts    # about 25 min; immutable ledgers in reports/ledger/
```

* `ledger.mts`: first-observed records (hash chain, write-once), labelled first-observed / closure-delayed / retrospective.
* `execution.mts`: bid/ask-correct paper execution with a cost grid; censors at the out-of-sample cut.
* `seal.mts`: one 15% out-of-sample cut for every chart; `developmentSeries()` is the only data a development run may use.
* Every report is a simulation on demo-feed history, never verified trading performance.

## Phase 03 additions (docs/research/phase-03-report.md)

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/freeze-v2.mts       # write-once: protocol-v2.json (before any outcome)
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-evaluation.mts   # evaluation.json (about 10 s)
```

* `protocol2.mts` / `execution2.mts`: protocol v2 (commission, gap exits, market entries that always fill, censoring at the cut). v1 files are untouched.
* `evaluation.mts`, `stats.mts`: development-period summaries (week-cluster bootstrap); no ranking.
* Only 1H, 30m and (with a warning) 15m, development segment, first-observed records. No 1m, 5m or sealed-period outcome.
* Every result is an offline historical simulation, never verified trading performance.

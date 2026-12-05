// Builds the immutable first-observed ledgers: one JSONL hash chain per engine and chart. No outcome is computed.
// Needs research/reports/oos-seal.json and baseline.json (run freeze.mts first). About 20 minutes.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/build-ledger.mts
import { existsSync, readFileSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import { DIRECTION_TIMEFRAME, SETUP_RULES } from "../../lib/signal/setups/engine.ts";
import type { Kind } from "./audits.mts";
import { hashRawData, hashSources } from "./dataset.mts";
import { loadSeries } from "./feed.mts";
import { chainLines, buildRecords, writeLedgerOnce } from "./ledger.mts";
import { REPORTS, SIMULATION_NOTICE, PROVENANCE, sha256, writeReport } from "./meta.mts";
import { PROTOCOL } from "./protocol.mts";

const seal = JSON.parse(readFileSync(new URL("oos-seal.json", REPORTS), "utf8"));
const data = hashRawData()!;
const sources = hashSources();
const TFS: ChartTimeframe[] = ["1H", "30m", "15m", "5m", "1m"];
const cache = new Map<ChartTimeframe, ReturnType<typeof loadSeries>>();
const load = (tf: ChartTimeframe) => cache.get(tf) ?? (cache.set(tf, loadSeries(tf)), cache.get(tf)!);
const FILE: Record<string, string> = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1H": "H1", "4H": "H4" };

const index: Record<string, unknown> = {};
for (const kind of ["trend", "range"] as Kind[]) {
  for (const tf of TFS) {
    const t0 = Date.now();
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const records = buildRecords(kind, load(tf), load(dirTf), PROTOCOL.pinnedSpreadUsd, seal.cutEpoch);
    const header = {
      notice: SIMULATION_NOTICE,
      provenance: PROVENANCE,
      kind,
      tf,
      directionTf: dirTf,
      pinnedSpreadUsd: PROTOCOL.pinnedSpreadUsd,
      productionDefaultSpreadUsd: SETUP_RULES.spread,
      protocolVersion: PROTOCOL.version,
      cutEpoch: seal.cutEpoch,
      newsCalendar: "no verified historical economic calendar: the engine's news gate only knows 2026-2027 (developer-compiled, unverified); earlier history was replayed without it",
      datasetSha256: { [`${FILE[tf]}.json`]: data[`${FILE[tf]}.json`], [`${FILE[dirTf]}.json`]: data[`${FILE[dirTf]}.json`] },
      engineSourceSha256: sources,
    };
    const text = chainLines(header, records).join("\n") + "\n";
    const name = `${kind}-${tf}.jsonl`;
    const url = new URL(`ledger/${name}`, REPORTS);
    const decision = writeLedgerOnce(name, existsSync(url) ? readFileSync(url, "utf8") : null, text);
    const by = (f: (r: (typeof records)[number]) => string) => records.reduce<Record<string, number>>((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {});
    index[`${kind}:${tf}`] = { file: `ledger/${name}`, sha256: sha256(text), setups: records.length, byObservation: by((r) => r.observation), bySegment: by((r) => r.segment) };
    console.log(`${kind} ${tf}: ${records.length} setups, ${decision} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
}
writeReport("ledger-index.json", { note: "Counts only. No outcome, win rate or profit is computed here.", ledgers: index });
console.log("done");

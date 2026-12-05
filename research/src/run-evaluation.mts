// Phase 03: historical evaluation of the frozen strategies on DEVELOPMENT-period, first-observed ledger records only, for
// Strict Trend and Range on 1H, 30m and (separately, with a warning) 15m. 1m, 5m and every sealed-period outcome are
// outside this script by construction: it reads only developmentSeries() and records marked "development".
// Needs the git-ignored raw history, the committed ledgers and a frozen research/reports/protocol-v2.json.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-evaluation.mts
import { readFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import { summarizeTrades, simulateRecords, overlapShare, type Trade } from "./evaluation.mts";
import { loadSeries } from "./feed.mts";
import { verifyLines, type SetupRecord } from "./ledger.mts";
import { REPORTS, canonical, sha256, writeReport } from "./meta.mts";
import { PROTOCOL } from "./protocol.mts";
import { PROTOCOL_V2 } from "./protocol2.mts";
import { developmentSeries } from "./seal.mts";

const read = (f: string) => readFileSync(new URL(f, REPORTS), "utf8");
const frozen = JSON.parse(read("protocol-v2.json"));
if (frozen.protocolHash !== sha256(canonical(PROTOCOL_V2))) throw new Error("protocol2.mts differs from the frozen protocol-v2.json: refusing to evaluate");
if (JSON.parse(read("baseline.json")).protocolHash !== sha256(canonical(PROTOCOL))) throw new Error("protocol v1 changed");
const seal = JSON.parse(read("oos-seal.json"));
const index = JSON.parse(read("ledger-index.json")).ledgers;
const cut: number = seal.cutEpoch;

const key = (c: { spreadUsd: number; slippageUsd: number; commissionUsd: number; fill: string }) => `spread${c.spreadUsd}_slip${c.slippageUsd}_comm${c.commissionUsd}_${c.fill}`;
const scenarios = PROTOCOL_V2.fills.flatMap((fill) =>
  PROTOCOL_V2.spreadGridUsd.flatMap((spreadUsd) => PROTOCOL_V2.slippageGridUsd.flatMap((slippageUsd) => PROTOCOL_V2.commissionGridUsd.map((commissionUsd) => ({ spreadUsd, slippageUsd, commissionUsd, fill })))),
);
const headline = PROTOCOL_V2.headline;
const headKey = key(headline);

const cells: Record<string, unknown> = {};
const headTrades: Record<string, Trade[]> = {};
for (const kind of PROTOCOL_V2.evaluation.kinds) {
  for (const tf of PROTOCOL_V2.evaluation.charts as readonly ChartTimeframe[]) {
    const name = `${kind}:${tf}`;
    const text = read(index[name].file);
    if (sha256(text) !== index[name].sha256) throw new Error(`${name}: ledger differs from ledger-index.json`);
    const lines = text.trimEnd().split("\n");
    if (!verifyLines(lines).ok) throw new Error(`${name}: ledger chain is broken`);
    const all = lines.slice(1).map((l) => JSON.parse(l) as SetupRecord);
    const records = all.filter((r) => r.segment === "development" && r.observation === PROTOCOL_V2.evaluation.sample);
    const dev = developmentSeries(loadSeries(tf), cut, TIMEFRAME_SECONDS[tf]); // the sealed bars are dropped here and never seen again
    if (dev.candles.length && dev.candles[dev.candles.length - 1].time + TIMEFRAME_SECONDS[tf] > cut) throw new Error("development series reaches into the sealed period");
    const perScenario: Record<string, unknown> = {};
    for (const c of scenarios) {
      const k = key(c);
      const trades = simulateRecords(records, dev, cut, c);
      if (k === headKey) headTrades[name] = trades;
      perScenario[k] = summarizeTrades(trades, k === headKey);
    }
    cells[name] = {
      kind,
      chart: tf,
      ledgerSetups: all.length,
      developmentFirstObserved: records.length,
      warning: tf === "15m" ? "LIMITED SAMPLE: 15m has a thin development period (most of its setups lie in the sealed period). Counts and intervals only; not comparable with 1H or 30m." : null,
      headline: perScenario[headKey],
      scenarios: perScenario,
    };
    console.log(`${name}: ${records.length} development first-observed`);
  }
}

const overlap: Record<string, unknown> = {};
for (const kind of PROTOCOL_V2.evaluation.kinds) {
  overlap[kind] = {
    "30m trades that open while a same-side 1H trade is open": overlapShare(headTrades[`${kind}:1H`], headTrades[`${kind}:30m`]),
    "15m trades that open while a same-side 30m trade is open": overlapShare(headTrades[`${kind}:30m`], headTrades[`${kind}:15m`]),
  };
}

writeReport("evaluation.json", {
  note: "OFFLINE HISTORICAL SIMULATION of the frozen strategies on development-period bars (before the sealed cut) of a demo-feed history. Not live performance, not a forecast. Charts overlap and are never pooled.",
  protocolVersion: PROTOCOL_V2.version,
  protocolHash: frozen.protocolHash,
  cutUtc: seal.cutUtc,
  sealedOutcomesComputed: false,
  m1m5Evaluated: false,
  headlineScenario: { ...headline, key: headKey },
  scenarioGridSize: scenarios.length,
  overlapAtHeadline: overlap,
  cells,
});
console.log("evaluation.json written");

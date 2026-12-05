// Freeze: records the production configuration, the source and dataset hashes, and the out-of-sample seal BEFORE any
// outcome is computed. Both files are write-once: running this again on the same inputs changes nothing; on different
// inputs it refuses (so a baseline can never be silently replaced).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/freeze.mts
import { existsSync, readFileSync } from "node:fs";
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { DIRECTION_TIMEFRAME, SETUP_RULES, TRADE_TIMEFRAMES } from "../../lib/signal/setups/engine.ts";
import { RANGE_RULES } from "../../lib/signal/setups/range-engine.ts";
import { hashRawData, hashSources, readSource } from "./dataset.mts";
import { MAX_SPREAD, PRODUCTION_BARS, loadSeries } from "./feed.mts";
import { REPORTS, canonical, sha256, writeReport } from "./meta.mts";
import { PROTOCOL } from "./protocol.mts";
import { computeSeal } from "./seal.mts";

const data = hashRawData();
if (!data) throw new Error("research/data/raw is missing: fetch the history first");

const iso = (s: number) => new Date(s * 1000).toISOString();
const seal = computeSeal(loadSeries("1H"));
const sealBody = {
  protocolVersion: PROTOCOL.version,
  rule: "one calendar cut for every chart: the most recent 15% of the 1H eligible period (first poll after warm-up to end of last bar), snapped down to Sunday 00:00 UTC",
  eligible: { firstUtc: iso(seal.firstEligibleEpoch), endUtc: iso(seal.endEligibleEpoch) },
  cutUtc: iso(seal.cutEpoch),
  cutEpoch: seal.cutEpoch,
  sealedFractionOfEligible: Math.round(((seal.endEligibleEpoch - seal.cutEpoch) / (seal.endEligibleEpoch - seal.firstEligibleEpoch)) * 10000) / 10000,
  developmentOutcomeRule: "outcome tracking uses only bars that closed before the cut; a setup unresolved at the cut is censored and excluded",
  outcomesInspectedBeforeSeal: false,
  datasetHashes: data,
};

const prior = new URL("oos-seal.json", REPORTS);
if (existsSync(prior)) {
  const old = JSON.parse(readFileSync(prior, "utf8"));
  if (old.cutEpoch !== sealBody.cutEpoch || canonical(old.datasetHashes) !== canonical(data)) throw new Error("oos-seal.json exists with a different cut or dataset: refusing to replace the seal");
  console.log("oos-seal.json unchanged");
} else {
  writeReport("oos-seal.json", sealBody);
  console.log("oos-seal.json written: cut", sealBody.cutUtc);
}

const rawManifest = JSON.parse(readFileSync(new URL("../data/raw/fetch-manifest.json", import.meta.url), "utf8"));
const alertWindow = /ALERT_WINDOW_MS\s*=\s*(\d+)\s*\*\s*60_?000/.exec(readSource("lib/alerts.ts"));
const baseline = {
  protocolVersion: PROTOCOL.version,
  protocolHash: sha256(canonical(PROTOCOL)),
  productionConfig: {
    SETUP_RULES,
    RANGE_RULES,
    DIRECTION_TIMEFRAME,
    TRADE_TIMEFRAMES,
    TIMEFRAME_SECONDS,
    PRODUCTION_BARS,
    MAX_SPREAD,
    alertWindowMinutes: alertWindow ? Number(alertWindow[1]) : null,
    note: "Detector thresholds (flag, false breakout, perfect order) are literals inside lib/signal/setups/detectors.ts and are frozen by the source hash below.",
  },
  sourceSha256: hashSources(),
  dataset: {
    sha256: data,
    fetchedAtUtc: rawManifest.fetchedAtUtc ?? rawManifest.fetched_at_utc ?? null,
    server: "MetaQuotes-Demo",
    note: "git-ignored; reproduce by re-running research/tools/fetch_mt5_history.py (a later fetch yields different bars and a different hash)",
  },
  phase01Artifacts: Object.fromEntries(
    ["data-audit.json", "implementation-audit.json", "sample-sizes.json"].map((f) => [f, sha256(readFileSync(new URL(f, REPORTS)))]),
  ),
};
const priorBase = new URL("baseline.json", REPORTS);
if (existsSync(priorBase)) {
  const old = JSON.parse(readFileSync(priorBase, "utf8"));
  if (canonical(old.sourceSha256) !== canonical(baseline.sourceSha256) || canonical(old.dataset.sha256) !== canonical(data) || old.protocolHash !== baseline.protocolHash)
    throw new Error("baseline.json exists and differs from the current sources, dataset or protocol: refusing to replace the frozen baseline");
  console.log("baseline.json unchanged");
} else {
  writeReport("baseline.json", baseline);
  console.log("baseline.json written");
}

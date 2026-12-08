// Deep Research Engine, Phase P3: a DESCRIPTIVE census of the Fundamental, Intermarket and Sentiment modules. Counts and as-of
// snapshots only; no hypothesis, forward return, outcome or backtest. Sources come from the committed registry: only admitted ones are read.
// ALFRED-derived inputs are withheld (FRED terms not cleared), so the Fundamental module returns "withheld-terms" without reading a value.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/deep/run-p3.mts
import { existsSync, readFileSync } from "node:fs";
import { cftcGoldObservations, parseVerifiedCftcGoldCsv } from "../src/cftc-import.mts";
import { writeReport } from "../src/meta.mts";
import { prepare } from "./context.mts";
import { fromCftcObservation } from "./evidence.mts";
import { fundamentalAt } from "./fundamental.mts";
import { loadCut } from "./gate.mts";
import { intermarketAt } from "./intermarket.mts";
import { crossUrl, loadDevelopment, xauUrl } from "./loader.mts";
import { FRED_TERMS_CLEARED } from "./registry.mts";
import { sentimentAt } from "./sentiment.mts";

const cut = loadCut();
const reg = JSON.parse(readFileSync(new URL("../reports/deep-source-registry.json", import.meta.url), "utf8")) as { sources: Array<{ id: string; status: string }> };
const status = (id: string) => reg.sources.find((s) => s.id === id)?.status ?? "absent";
const at = (iso: string) => Date.parse(iso) / 1000;

// Fundamental: nothing is read while the terms are not cleared
const fundamental = fundamentalAt([], at("2019-12-31T19:00:00Z"), cut.epoch, FRED_TERMS_CLEARED);

// Sentiment: the five verified CFTC reports (registry: admitted)
let sentiment: unknown = { status: "source not admitted or absent" };
const cftcPath = new URL("../data/cftc/phase-08-9/cmx-gold-dec2019-verified.csv", import.meta.url);
if (status("cftc-cmx-gold-verified-2019-12") === "admitted" && existsSync(cftcPath)) {
  const data = cftcGoldObservations(parseVerifiedCftcGoldCsv(readFileSync(cftcPath, "utf8"))).observations.map(fromCftcObservation);
  sentiment = Object.fromEntries(["2015-06-01T00:00:00Z", "2019-12-05T00:00:00Z", "2019-12-14T12:00:00Z", "2019-12-31T19:00:00Z", "2020-03-01T00:00:00Z", "2024-05-11T00:00:00Z"].map((t) => [t, sentimentAt(data, at(t), cut.epoch)]));
}

// Intermarket: XAUUSD vs XAGUSD D1 at each year end (the last closed D1 bar of the year), only if XAGUSD is admitted
let intermarket: unknown = { status: "XAGUSD not admitted or absent" };
if (status("xagusd-d1") === "admitted" && existsSync(crossUrl("XAGUSD", "D1")) && existsSync(xauUrl("D1"))) {
  const g = prepare(loadDevelopment(xauUrl("D1"), "XAUUSD", "1D", cut.epoch).series);
  const s = prepare(loadDevelopment(crossUrl("XAGUSD", "D1"), "XAGUSD", "1D", cut.epoch).series);
  const rows: Record<string, unknown> = {};
  for (let y = 2005; y <= 2024; y++) {
    const asOf = Math.min(at(`${y}-12-31T23:59:59Z`), cut.epoch);
    rows[String(y)] = intermarketAt(g, s, asOf).facts;
  }
  intermarket = { pairTf: "1D", asOfRule: "last closed D1 bar at 31 December (2024: at the cut)", rows };
}

writeReport("deep-p3-descriptive-census.json", {
  purpose: "P3 descriptive census of the Fundamental, Intermarket and Sentiment modules. As-of snapshots only: no hypothesis, forward return, outcome or backtest.",
  cut: { epoch: cut.epoch, utc: cut.utc, source: cut.source },
  inputs: { fredTermsCleared: FRED_TERMS_CLEARED, registryStatus: { alfred: ["dfii10-alfred", "dtwexbgs-alfred", "cpiaucsl-alfred", "payems-alfred"].map((id) => [id, status(id)]), cftc: status("cftc-cmx-gold-verified-2019-12"), xagusdD1: status("xagusd-d1"), eurusdD1: status("eurusd-d1") } },
  lookRegister: [
    { id: "deep-p3-census-v1", date: "2026-12-08", data: "CFTC extract (5 reports); XAUUSD and XAGUSD D1 development bars", what: "as-of snapshots of sentiment at six instants and trailing co-movement of XAUUSD and XAGUSD at 20 year ends", hypothesisTested: false, outcomesComputed: false, note: "Correlations are reported with their windows and previous-window values; none is related to a later price. ALFRED inputs were not read." },
  ],
  fundamental,
  sentiment,
  intermarket,
});
console.log("ok");

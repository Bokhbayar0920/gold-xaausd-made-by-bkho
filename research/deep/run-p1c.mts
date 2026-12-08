// Deep Research Engine: Friday-close clock check, run ONCE under the rule declared in
// docs/research/deep-research-engine-architecture.md section 10 (constants in tz-close.mts). Timestamps only; reads H1 development
// bars through the cut gate; no price, no outcome, no backtest.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/deep/run-p1c.mts
// Order: (1) validity gate on XAUUSD (its close must pass the New York rule, else the whole check is INVALID and nothing is admitted);
// (2) EURUSD, GBPUSD, USDJPY; (3) XAGUSD for information.
import { existsSync, readFileSync } from "node:fs";
import { writeReport } from "../src/meta.mts";
import { loadCut } from "./gate.mts";
import { crossUrl, loadDevelopment, xauUrl } from "./loader.mts";
import { CLOSE_RULE, evaluateFridayCloses, fridayCloses } from "./tz-close.mts";

const cut = loadCut();
if (!existsSync(xauUrl("H1"))) throw new Error("research/data/raw is not on this machine");

const xau = loadDevelopment(xauUrl("H1"), "XAUUSD", "1H", cut.epoch);
const xf = fridayCloses(xau.series);
const xr = evaluateFridayCloses(xf.closes, xf.notFriday);
const valid = xr.verdict === "PASS";

const perSymbol: Record<string, unknown> = {};
const verdicts: Record<string, string> = {};
for (const sym of ["EURUSD", "GBPUSD", "USDJPY", "XAGUSD"] as const) {
  const u = crossUrl(sym, "H1");
  if (!existsSync(u)) throw new Error(`${u.pathname} is missing`);
  const l = loadDevelopment(u, sym, "1H", cut.epoch);
  const f = fridayCloses(l.series);
  const r = evaluateFridayCloses(f.closes, f.notFriday);
  verdicts[sym] = valid ? r.verdict : "INVALID-TEST";
  const meta = (JSON.parse(readFileSync(u, "utf8")) as { meta: Record<string, unknown> }).meta;
  perSymbol[sym] = { ...r, developmentH1Bars: l.series.candles.length, droppedAfterCut: l.droppedAfterCut, fileMeta: meta };
}
writeReport("deep-timezone-friday-close.json", {
  purpose: "Friday-close check of the broker-clock -> UTC model on EURUSD, GBPUSD, USDJPY, XAGUSD (timestamps only; not a backtest). Rule declared before the run in docs/research/deep-research-engine-architecture.md section 10.",
  provenanceOfThisReport: "per-source: MetaQuotes-Demo MT5 terminal, files fetched 2026-12-08 by evaluation/cross-market/fetch.py, times are the broker server clock. The top-level _meta provenance line names XAUUSD and does not apply to these symbols.",
  cut: { epoch: cut.epoch, utc: cut.utc, source: cut.source },
  closeRule: CLOSE_RULE,
  testValidity: { symbol: "XAUUSD", mustPassNewYorkRule: true, valid, result: xr },
  symbols: perSymbol,
  verdicts,
});
console.log(JSON.stringify({ xauValid: valid, xauVerdict: xr.verdict, verdicts }));

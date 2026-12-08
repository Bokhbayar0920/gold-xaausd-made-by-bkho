// Deep Research Engine, Phase P1: source registry, cut gate and the weekly-open timezone test on the four extra symbols.
// Offline and read-only: no backtest, no price analysis, reserve rows are dropped by the gate and only counted.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/deep/run-p1.mts
// Order matters: (1) the test must reproduce the frozen XAUUSD development exceptions, otherwise the test itself is invalid and
// nothing else runs; (2) the four symbols are evaluated ONCE under the rule in tz.mts; (3) the registry is written.
import { existsSync, readFileSync } from "node:fs";
import { writeReport } from "../src/meta.mts";
import { loadCut } from "./gate.mts";
import { crossUrl, loadDevelopment, xauUrl } from "./loader.mts";
import { buildRegistry, type Verdict } from "./registry.mts";
import { PASS_RULE, evaluateWeeklyOpens, weeklyOpens } from "./tz.mts";

export const FROZEN_XAU_DEVELOPMENT_EXCEPTIONS = ["2012-03-12 02:00", "2012-03-19 02:00"];
const SYMBOLS = ["EURUSD", "GBPUSD", "USDJPY", "XAGUSD"] as const;

const cut = loadCut();
if (!existsSync(xauUrl("H1"))) throw new Error("research/data/raw is not on this machine");

// (1) validity of the test on XAUUSD H1, development only
const xau = loadDevelopment(xauUrl("H1"), "XAUUSD", "1H", cut.epoch);
const xw = weeklyOpens(xau.series);
const xr = evaluateWeeklyOpens(xw.opens, xw.notSunday);
const got = xr.exceptions.map((e) => e.weekOpenServer).sort();
if (JSON.stringify(got) !== JSON.stringify(FROZEN_XAU_DEVELOPMENT_EXCEPTIONS)) throw new Error(`test invalid: XAUUSD development exceptions ${JSON.stringify(got)} differ from the frozen ${JSON.stringify(FROZEN_XAU_DEVELOPMENT_EXCEPTIONS)}`);

// (2) the four symbols, once
const verdicts: Record<string, Verdict> = {};
const perSymbol: Record<string, unknown> = {};
for (const sym of SYMBOLS) {
  const u = crossUrl(sym, "H1");
  if (!existsSync(u)) throw new Error(`${u.pathname} is missing`);
  const l = loadDevelopment(u, sym, "1H", cut.epoch);
  const w = weeklyOpens(l.series);
  const r = evaluateWeeklyOpens(w.opens, w.notSunday);
  verdicts[sym] = r.verdict;
  const meta = (JSON.parse(readFileSync(u, "utf8")) as { meta: Record<string, unknown> }).meta;
  perSymbol[sym] = { ...r, developmentH1Bars: l.series.candles.length, droppedAfterCut: l.droppedAfterCut, fileMeta: meta };
}
writeReport("deep-timezone-validation-fx.json", {
  purpose: "Weekly-open test of the broker-clock -> UTC model on EURUSD, GBPUSD, USDJPY, XAGUSD (timestamps only; not a backtest)",
  provenanceOfThisReport: "per-source: MetaQuotes-Demo MT5 terminal, files fetched 2026-12-08 by evaluation/cross-market/fetch.py, times are the broker server clock. The top-level _meta provenance line names XAUUSD and does not apply to these symbols.",
  cut: { epoch: cut.epoch, utc: cut.utc, source: cut.source },
  passRule: PASS_RULE,
  testValidity: { symbol: "XAUUSD", frozenDevelopmentExceptions: FROZEN_XAU_DEVELOPMENT_EXCEPTIONS, reproduced: true, result: xr },
  symbols: perSymbol,
  verdicts,
});

// (3) registry
const { entries, checks } = buildRegistry(cut, verdicts);
writeReport("deep-source-registry.json", {
  purpose: "Deep Research Engine source registry (layer L0): every source, its clock, availability rule, development range and status",
  cut: { epoch: cut.epoch, utc: cut.utc, source: cut.source },
  checks,
  counts: { admitted: entries.filter((e) => e.status === "admitted").length, pending: entries.filter((e) => e.status === "pending-timezone-validation").length, excluded: entries.filter((e) => e.status === "excluded").length },
  sources: entries,
});
console.log(JSON.stringify({ verdicts, counts: { admitted: entries.filter((e) => e.status === "admitted").length, excluded: entries.filter((e) => e.status === "excluded").length } }));

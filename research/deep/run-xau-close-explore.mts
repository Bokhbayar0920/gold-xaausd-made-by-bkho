// POST-HOC EXPLORATORY (not a predeclared test, not used for admission): the XAUUSD H1 Friday-close UTC time by calendar year and
// US DST state, written because the predeclared validity gate in run-p1c.mts failed and the reason should be on record.
// Timestamps only. Development bars only.
import { writeReport } from "../src/meta.mts";
import { loadCut } from "./gate.mts";
import { loadDevelopment, xauUrl } from "./loader.mts";
import { fridayCloses } from "./tz-close.mts";

const cut = loadCut();
const l = loadDevelopment(xauUrl("H1"), "XAUUSD", "1H", cut.epoch);
const f = fridayCloses(l.series).closes.filter((c) => !c.early);
const byYear: Record<string, Record<string, number>> = {};
const byYearRegime: Record<string, Record<string, number>> = {};
for (const c of f) {
  const y = c.closeUtc.slice(0, 4);
  const hmUtc = c.closeUtc.slice(11);
  const k = `${y} ${c.usDst ? "US-DST" : "US-std"}`;
  (byYear[k] ??= {})[hmUtc] = (byYear[k][hmUtc] ?? 0) + 1;
  const r = `${y} ${c.regime}`;
  (byYearRegime[r] ??= {})[hmUtc] = (byYearRegime[r][hmUtc] ?? 0) + 1;
}
writeReport("deep-xau-friday-close-by-year.json", {
  purpose: "POST-HOC exploratory tally of XAUUSD Friday-close UTC times (timestamps only). Not predeclared, not a test, not used for admission.",
  closes: f.length,
  byYearAndUsDst: byYear,
  byYearAndRegime: byYearRegime,
});
console.log(f.length);

// Deep Research Engine: writes research/reports/deep-source-registry.json from the committed timezone reports (open test and
// Friday-close check). Offline, read-only, deterministic. Supersedes the registry step of run-p1.mts.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/deep/run-registry.mts
import { readFileSync } from "node:fs";
import { writeReport } from "../src/meta.mts";
import { loadCut } from "./gate.mts";
import { FRED_TERMS_CLEARED, buildRegistry, type Verdict } from "./registry.mts";

const read = (n: string) => JSON.parse(readFileSync(new URL(`../reports/${n}`, import.meta.url), "utf8"));
const open = read("deep-timezone-validation-fx.json") as { verdicts: Record<string, Verdict> };
const close = read("deep-timezone-friday-close.json") as { testValidity: { valid: boolean }; verdicts: Record<string, string> };
const cut = loadCut();
const { entries, checks } = buildRegistry(cut, open.verdicts, { valid: close.testValidity.valid, verdicts: close.verdicts });
const count = (s: string) => entries.filter((e) => e.status === s).length;
writeReport("deep-source-registry.json", {
  purpose: "Deep Research Engine source registry (layer L0): every source, its clock, availability rule, development range, terms and status",
  cut: { epoch: cut.epoch, utc: cut.utc, source: cut.source },
  inputs: { weeklyOpenReport: "deep-timezone-validation-fx.json", fridayCloseReport: "deep-timezone-friday-close.json", fredTermsCleared: FRED_TERMS_CLEARED },
  checks,
  counts: { admitted: count("admitted"), withheldTerms: count("withheld-terms"), pending: count("pending-timezone-validation"), excluded: count("excluded") },
  sources: entries,
});
console.log(JSON.stringify({ admitted: count("admitted"), withheldTerms: count("withheld-terms"), pending: count("pending-timezone-validation"), excluded: count("excluded") }));

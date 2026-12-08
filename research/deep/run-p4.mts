// Deep Research Engine, Phase P4: writes the unified descriptive snapshot report. One run; no backtest, no hypothesis, no reserve read.
// Design and anchors: docs/research/deep-research-engine-architecture.md section 14.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/deep/run-p4.mts
import { writeReport } from "../src/meta.mts";
import { loadInputs } from "./inputs.mts";
import { buildReport } from "./report.mts";

const loaded = loadInputs();
if (!loaded.inputs.xau.H1) throw new Error("research/data/raw is not on this machine, or xauusd-h1 is not admitted");
const report = buildReport(loaded);
writeReport("deep-p4-historical-snapshots.json", report);
console.log("ok", (report.selfChecks as Record<string, unknown>));

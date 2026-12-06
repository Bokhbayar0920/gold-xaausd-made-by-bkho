// Phase 08.4 example (offline, console only): describes a locally saved DFII10 file. Reads research/data/fred/ (git-ignored);
// the file comes from a manual public download of https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFII10 - nothing is fetched here.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-fred-example.mts
import { readFileSync } from "node:fs";
import { coverage, DFII10, parseFredCsv, toObservations } from "./fred-import.mts";
import { createMarketContext } from "./market-context.mts";

const records = parseFredCsv(readFileSync(new URL("../data/fred/DFII10.csv", import.meta.url), "utf8"));
const cov = coverage(records);
const { observations, excluded } = toObservations(records);
console.log(`${DFII10.id} (${DFII10.units}, ${DFII10.frequency}) - ${DFII10.source}`);
console.log(cov);
console.log(`usable in historical replay: ${observations.length}; excluded: ${excluded.length} (${[...new Set(excluded.map((e) => e.reason))].join("; ") || "none"})`);
const t = Date.parse("2020-01-01T00:00:00Z") / 1000;
const snap = createMarketContext(observations, { fundamental: [DFII10.id] }).asOf(t);
console.log("context as of 2020-01-01:", snap.categories.fundamental.map((o) => `${o.name}=${o.status === "available" ? (o as { value: number }).value : "MISSING"}`).join(", "));

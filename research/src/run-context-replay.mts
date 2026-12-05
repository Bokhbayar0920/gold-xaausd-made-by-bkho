// Phase 08.3 example (read-only, prints to the console, writes nothing): descriptive context snapshots over the
// DEVELOPMENT period of the 1H history. The cut comes from the frozen oos-seal.json; the sealed period is unreachable.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/run-context-replay.mts [stride]
import { readFileSync } from "node:fs";
import { walkContext } from "./context-replay.mts";
import { loadSeries } from "./feed.mts";

const cutEpoch = (JSON.parse(readFileSync(new URL("../reports/oos-seal.json", import.meta.url), "utf8")) as { cutEpoch: number }).cutEpoch;
const steps = walkContext(loadSeries("1H"), cutEpoch, { stride: Number(process.argv[2]) || 20000 });
for (const { now, context } of steps) {
  console.log(new Date(now * 1000).toISOString());
  for (const [cat, list] of Object.entries(context.categories)) {
    console.log(`  ${cat}: ${list.map((o) => (o.status === "available" ? `${o.name}=${(o as { value: number }).value.toPrecision(4)}` : `${o.name}=MISSING`)).join(", ") || "-"}`);
  }
}

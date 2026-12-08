// Writes lib/deep-research-data.json: the reviewed display copy of the Deep Research Engine historical report for the web page.
// It lives outside research/ because research code writes only under research/reports (tests/research-isolation.test.mts).
// It reads two committed files (the P4 report and the source registry), re-runs nothing and reads no bars or reserve.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/deep-web/export.mts
import { readFileSync, writeFileSync } from "node:fs";
import { projectForWeb, serialize } from "../../research/deep/export-web.mts";

const REPO = new URL("../../", import.meta.url);
const reportText = readFileSync(new URL("research/reports/deep-p4-historical-snapshots.json", REPO), "utf8");
const registry = JSON.parse(readFileSync(new URL("research/reports/deep-source-registry.json", REPO), "utf8")) as Record<string, unknown>;
const data = projectForWeb(JSON.parse(reportText) as Record<string, unknown>, registry, reportText);
const text = serialize(data);
writeFileSync(new URL("lib/deep-research-data.json", REPO), text);
console.log("wrote lib/deep-research-data.json", text.length, "bytes,", (data.anchors as unknown[]).length, "anchors");

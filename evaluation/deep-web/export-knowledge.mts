// Writes lib/deep-knowledge-data.json from a local Obsidian vault, READ-ONLY (it only lists and reads .md files).
// The vault path is an argument so no absolute path is committed. Only titles, folders, status, tags, a per-note hash and links are kept.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs evaluation/deep-web/export-knowledge.mts "<vault dir>"
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildVaultGraph, serializeKnowledge, type VaultFile } from "./knowledge-graph.mts";

const vault = process.argv[2];
if (!vault) { console.error("usage: export-knowledge.mts <vault dir>"); process.exit(2); }
const files: VaultFile[] = [];
const walk = (dir: string, rel: string) => {
  for (const e of readdirSync(join(dir), { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue; // .obsidian and other tool folders are not notes
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(join(dir, e.name), r);
    else if (e.name.toLowerCase().endsWith(".md")) files.push({ path: r, text: readFileSync(join(dir, e.name), "utf8") });
  }
};
walk(vault, "");
const data = buildVaultGraph(files);
writeFileSync(new URL("../../lib/deep-knowledge-data.json", import.meta.url), serializeKnowledge(data));
console.log("notes", data.meta.notes, "edges", data.meta.uniqueEdges, "resolved", data.meta.resolvedLinks, "unresolved", data.meta.unresolvedLinks, "ambiguous", data.meta.ambiguousLinks, "nonNote", data.meta.nonNoteLinks);
console.log(JSON.stringify(data.meta.statusCounts));

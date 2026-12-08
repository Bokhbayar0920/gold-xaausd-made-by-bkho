// Pure: turns the text of Obsidian notes into the node/edge list shown by the Knowledge Network.
// Nodes are note files; an edge exists only where a note contains a [[wikilink]] that resolves to exactly one other note.
// Nothing is inferred from content: no tag matching, no similarity, no co-mention. Titles come from file names.
import { createHash } from "node:crypto";
import { cleanText } from "../../research/deep/export-web.mts";

export interface VaultFile { path: string; text: string }
export interface KnowledgeNode {
  id: number;
  title: string;
  folder: string;
  type: string | null;
  status: string | null;
  tags: string[];
  template: boolean;
  bookRecord: boolean;
  sha256: string;
}
export interface KnowledgeEdge { from: number; to: number; count: number }
export interface KnowledgeData {
  meta: {
    notes: number;
    resolvedLinks: number;
    uniqueEdges: number;
    unresolvedLinks: number;
    ambiguousLinks: number;
    nonNoteLinks: number;
    statusCounts: Record<string, number>;
    notice: string;
  };
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
}

const norm = (s: string) => s.replace(/\r\n/g, "\n");
const sha = (s: string) => createHash("sha256").update(norm(s)).digest("hex");

function frontmatter(text: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---/.exec(norm(text));
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/\s+#.*$/, "").trim();
  }
  return out;
}
function tagsOf(v: string | undefined): string[] {
  if (!v) return [];
  return v.replace(/^\[|\]$/g, "").split(",").map((t) => t.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
}
const stripCode = (t: string) => t.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");

/** The link target of a wikilink body: drops |alias, #heading and ^block, and a trailing .md. */
export function linkTarget(body: string): string {
  return body.split("|")[0].split("#")[0].split("^")[0].trim().replace(/\.md$/i, "");
}

export function buildVaultGraph(files: VaultFile[]): KnowledgeData {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const nodes: KnowledgeNode[] = sorted.map((f, id) => {
    const fm = frontmatter(f.text);
    const slash = f.path.lastIndexOf("/");
    const base = f.path.slice(slash + 1).replace(/\.md$/i, "");
    const folder = slash < 0 ? "" : f.path.slice(0, slash);
    return {
      id,
      title: cleanText(base),
      folder: cleanText(folder),
      type: fm.type ? cleanText(fm.type.replace(/^["']|["']$/g, "")) : null,
      status: fm.status ? cleanText(fm.status.replace(/^["']|["']$/g, "")) : null,
      tags: tagsOf(fm.tags).map(cleanText),
      template: /template/i.test(base),
      bookRecord: folder === "Books" && base !== "README",
      sha256: sha(f.text),
    };
  });
  const byBase = new Map<string, number[]>();
  const byPath = new Map<string, number[]>();
  sorted.forEach((f, i) => {
    const noExt = f.path.replace(/\.md$/i, "").toLowerCase();
    const base = noExt.slice(noExt.lastIndexOf("/") + 1);
    (byBase.get(base) ?? byBase.set(base, []).get(base)!).push(i);
    (byPath.get(noExt) ?? byPath.set(noExt, []).get(noExt)!).push(i);
  });
  const counts = new Map<string, number>();
  let resolved = 0, unresolved = 0, ambiguous = 0, nonNote = 0;
  sorted.forEach((f, from) => {
    for (const m of stripCode(norm(f.text)).matchAll(/!?\[\[([^\]\n]+?)\]\]/g)) {
      const target = linkTarget(m[1]);
      if (!target) continue;
      if (/\.(pdf|png|jpe?g|gif|svg|csv|json|txt)$/i.test(target)) { nonNote++; continue; }
      const key = target.toLowerCase();
      const hits = key.includes("/") ? byPath.get(key) : byBase.get(key);
      if (!hits) { unresolved++; continue; }
      if (hits.length > 1) { ambiguous++; continue; }
      const to = hits[0];
      if (to === from) continue;
      resolved++;
      const k = `${from}>${to}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  });
  const edges: KnowledgeEdge[] = [...counts.entries()]
    .map(([k, count]) => { const [a, b] = k.split(">").map(Number); return { from: a, to: b, count }; })
    .sort((x, y) => x.from - y.from || x.to - y.to);
  const statusCounts: Record<string, number> = {};
  for (const n of nodes) { const s = n.status ?? "none"; statusCounts[s] = (statusCounts[s] ?? 0) + 1; }
  return {
    meta: {
      notes: nodes.length,
      resolvedLinks: resolved,
      uniqueEdges: edges.length,
      unresolvedLinks: unresolved,
      ambiguousLinks: ambiguous,
      nonNoteLinks: nonNote,
      statusCounts,
      notice: "Nodes are note files and edges are [[wikilinks]] between them, read from the notes. Titles, folders, status and tags only; no note text is copied. Unresolved and ambiguous links draw no edge.",
    },
    nodes,
    edges,
  };
}

export function serializeKnowledge(d: KnowledgeData): string {
  const lines = [
    "{",
    `"meta": ${JSON.stringify(d.meta)},`,
    `"nodes": [`,
    d.nodes.map((n) => JSON.stringify(n)).join(",\n"),
    "],",
    `"edges": [`,
    d.edges.map((e) => JSON.stringify(e)).join(",\n"),
    "]",
    "}",
    "",
  ];
  return lines.join("\n");
}

/**
 * Chart projection for the Deep Research terminal (pure; no I/O, no React).
 * Every number here is copied from lib/deep-research-data.json (the reviewed P4 display copy) and every vault node/edge
 * from lib/deep-knowledge-data.json. A missing value stays null: no interpolation, no estimate, no score.
 */
import type { DeepAnchor, DeepResearchData, DeepSection } from "./deep-research-types";
import { forceLayout, type Vec3 } from "./deep-viz-layout";

export const VIZ_TFS = ["M15", "M30", "H1", "H4", "D1", "W1"] as const;
export const CORR_TFS = ["H1", "H4", "D1"] as const;
export const CORR_WINDOWS = [20, 60, 250] as const;
export const RADAR_MODULES = ["technical", "regime", "volume", "microstructure", "intermarket", "fundamental", "sentiment", "quantitative"] as const;
export const RADAR_STATUSES = ["ok", "partial", "missing", "withheld-terms"] as const;

export type DomainKind = "fixed" | "zero" | "symmetric" | "free";
export interface MetricDef {
  id: string;
  module: "technical" | "regime" | "volume";
  /** where the number sits inside a section's facts */
  path: string[];
  domain: DomainKind;
  fixed?: [number, number];
}

/** Measures offered on the surfaces. All come from allowlisted facts; none is a price level. */
export const METRICS: MetricDef[] = [
  { id: "rsi14", module: "technical", path: ["rsi14"], domain: "fixed", fixed: [0, 100] },
  { id: "stochK14", module: "technical", path: ["stochK14"], domain: "fixed", fixed: [0, 100] },
  { id: "adx14", module: "technical", path: ["adx14"], domain: "zero" },
  { id: "plusDi14", module: "technical", path: ["plusDi14"], domain: "zero" },
  { id: "minusDi14", module: "technical", path: ["minusDi14"], domain: "zero" },
  { id: "bollPctB", module: "technical", path: ["bollPctB"], domain: "free" },
  { id: "bollBandwidth", module: "technical", path: ["bollBandwidth"], domain: "zero" },
  { id: "atrPctOfClose", module: "technical", path: ["atrPctOfClose"], domain: "zero" },
  { id: "roc10Pct", module: "technical", path: ["roc10Pct"], domain: "symmetric" },
  { id: "ema20MinusEma50InAtr", module: "technical", path: ["ema20MinusEma50InAtr"], domain: "symmetric" },
  { id: "closeMinusEma50InAtr", module: "technical", path: ["closeMinusEma50InAtr"], domain: "symmetric" },
  { id: "volatilityPercentile", module: "regime", path: ["volatilityPercentile", "value"], domain: "fixed", fixed: [0, 100] },
  { id: "tickVolumeCorr", module: "volume", path: ["corrAbsChangeTickVolume100", "value"], domain: "fixed", fixed: [-1, 1] },
];
export const METRIC_IDS = METRICS.map((m) => m.id);

export interface VizAnchor { index: number; iso: string; date: string; yearEnd: boolean; why: string }
export interface VizMetric {
  id: string;
  module: string;
  domain: DomainKind;
  lo: number;
  hi: number;
  /** [chronological anchor][timeframe]; null = not available at that cell */
  values: (number | null)[][];
  /** status of the section the value was read from, same shape; "missing" when the section has no facts */
  status: string[][];
}
export interface VizCorrCell { window: number; corr: number; pairs: number; previous: number | null; previousPairs: number | null }
export interface VizCorrTf { tf: string; status: string; windows: (VizCorrCell | null)[] }
export interface VizMarket { id: string; state: "present" | "excluded" | "withheld-terms" | "absent"; reason: string }
export interface VizRadar { module: string; counts: Record<string, number>; total: number }

export type KnowledgeGroup = "book" | "book-note" | "connection" | "concept" | "evidence" | "index" | "template" | "conflict" | "family";
export interface VizKNode { id: number; label: string; group: KnowledgeGroup; folder: string; status: string | null; degree: number; pos: Vec3; detail: string | null }
export interface VizKEdge { a: number; b: number; kind: "link" | "names"; count: number }
export interface VizKnowledge {
  nodes: VizKNode[];
  edges: VizKEdge[];
  meta: { notes: number; linkEdges: number; nameEdges: number; unresolved: number; draft: number; unverified: number; noStatus: number; conflicts: number; families: number };
}

export interface VizPayload {
  tfs: string[];
  /** chronological */
  anchors: VizAnchor[];
  /** position of each original anchor index in the chronological list */
  chronoOfIndex: number[];
  metrics: VizMetric[];
  corr: VizCorrTf[][]; // [chronological anchor][pair timeframe]
  markets: VizMarket[];
  radar: VizRadar[];
  radarDays: number;
  knowledge: VizKnowledge;
  cutDate: string;
}

// ---- vault data (shape of lib/deep-knowledge-data.json) ----
export interface RawKnowledge {
  meta: { notes: number; unresolvedLinks: number };
  nodes: { id: number; title: string; folder: string; type: string | null; status: string | null; tags: string[]; template: boolean; bookRecord: boolean }[];
  edges: { from: number; to: number; count: number }[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function dig(facts: Record<string, unknown> | null, path: string[]): number | null {
  let cur: unknown = facts;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[key];
  }
  return num(cur);
}

function section(a: DeepAnchor, mod: MetricDef["module"], tf: string): DeepSection | undefined {
  return (a[mod] as Record<string, DeepSection>)[tf];
}

export function chronological(data: DeepResearchData): { order: number[]; anchors: VizAnchor[] } {
  const order = data.anchors.map((_, i) => i).sort((x, y) => (data.anchors[x].asOfUtc < data.anchors[y].asOfUtc ? -1 : data.anchors[x].asOfUtc > data.anchors[y].asOfUtc ? 1 : 0));
  const anchors = order.map((i) => {
    const a = data.anchors[i];
    return { index: i, iso: a.asOfUtc, date: a.asOfUtc.slice(0, 10), yearEnd: /-12-31T19:00:00Z$/.test(a.asOfUtc), why: a.why };
  });
  return { order, anchors };
}

export function buildMetric(data: DeepResearchData, def: MetricDef, order: number[]): VizMetric {
  const values: (number | null)[][] = [];
  const status: string[][] = [];
  for (const i of order) {
    const a = data.anchors[i];
    const row: (number | null)[] = [], st: string[] = [];
    for (const tf of VIZ_TFS) {
      const s = section(a, def.module, tf);
      row.push(s && s.facts ? dig(s.facts, def.path) : null);
      st.push(s ? s.status : "missing");
    }
    values.push(row); status.push(st);
  }
  const all = values.flat().filter((v): v is number => v !== null);
  const dmin = all.length ? Math.min(...all) : 0, dmax = all.length ? Math.max(...all) : 1;
  let lo: number, hi: number;
  switch (def.domain) {
    case "fixed": [lo, hi] = def.fixed ?? [dmin, dmax]; break;
    case "zero": lo = 0; hi = Math.max(dmax, 0); break;
    case "symmetric": { const m = Math.max(Math.abs(dmin), Math.abs(dmax)); lo = -m; hi = m; break; }
    default: lo = dmin; hi = dmax;
  }
  if (hi === lo) hi = lo + 1;
  return { id: def.id, module: def.module, domain: def.domain, lo, hi, values, status };
}

export function buildCorr(data: DeepResearchData, order: number[]): VizCorrTf[][] {
  return order.map((i) => CORR_TFS.map((tf): VizCorrTf => {
    const s = data.anchors[i].intermarket[tf];
    const list = (s?.facts?.correlations ?? []) as { window: number; pairs: number; corr: number; previousWindowCorr?: number; previousPairs?: number }[];
    return {
      tf,
      status: s ? s.status : "missing",
      windows: CORR_WINDOWS.map((w) => {
        const c = list.find((x) => x.window === w);
        const corr = c ? num(c.corr) : null;
        if (!c || corr === null) return null;
        return { window: w, corr, pairs: c.pairs, previous: num(c.previousWindowCorr), previousPairs: typeof c.previousPairs === "number" ? c.previousPairs : null };
      }),
    };
  }));
}

/** Which markets the data can say anything about. States and reasons are the registry's own words. */
export function buildMarkets(data: DeepResearchData): VizMarket[] {
  const reg = new Map(data.registry.sources.map((s) => [s.id, s]));
  const out: VizMarket[] = [];
  const push = (id: string, sourceId: string, fallback: VizMarket["state"]) => {
    const s = reg.get(sourceId);
    const state: VizMarket["state"] = !s ? fallback : s.status === "admitted" ? "present" : s.status === "withheld-terms" ? "withheld-terms" : "excluded";
    out.push({ id, state, reason: s ? s.reason : "" });
  };
  push("XAUUSD", "xauusd-h1", "present");
  push("XAGUSD", "xagusd-h1", "present");
  push("EURUSD", "eurusd-h1", "excluded");
  push("GBPUSD", "gbpusd-h1", "excluded");
  push("USDJPY", "usdjpy-h1", "excluded");
  push("Broad dollar index", "dtwexbgs-alfred", "withheld-terms");
  // The remaining markets are named by the data's own missing line ("SPX, VIX, oil, US2Y, breakevens: not in the data").
  let line = "";
  for (const a of data.anchors) { const l = (a.intermarket.H1?.missing ?? []).find((m) => /not in the data/.test(m)); if (l) { line = l; break; } }
  const names = line ? line.split(":")[0].split(",").map((s) => s.trim()).filter(Boolean) : [];
  for (const n of names) out.push({ id: n, state: "absent", reason: line });
  return out;
}

export function buildRadar(data: DeepResearchData): VizRadar[] {
  return RADAR_MODULES.map((module) => {
    const counts: Record<string, number> = Object.fromEntries(RADAR_STATUSES.map((s) => [s, 0]));
    for (const [key, byStatus] of Object.entries(data.census.statusDays)) {
      if (key !== module && !key.startsWith(module + "/")) continue;
      for (const [st, n] of Object.entries(byStatus)) counts[st] = (counts[st] ?? 0) + n;
    }
    const total = Object.values(counts).reduce((x, y) => x + y, 0);
    return { module, counts, total };
  });
}

// ---- knowledge network ----
function groupOf(n: RawKnowledge["nodes"][number]): KnowledgeGroup {
  if (n.template || n.type === "template") return "template";
  if (n.bookRecord) return "book";
  if (n.folder === "") return "index"; // root files (index, welcome and the vault's own instruction files)
  if (n.folder === "Book Notes") return "book-note";
  if (n.folder === "Knowledge Connections") return "connection";
  if (n.type === "index") return "index";
  if (["Evidence Library", "Research Library", "Experience Memory"].includes(n.folder)) return "evidence";
  return "concept";
}

const surnameOf = (bookTitle: string) => {
  const author = bookTitle.split(" - ")[0].trim();
  const parts = author.split(/\s+/);
  return parts[parts.length - 1];
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function buildKnowledge(data: DeepResearchData, raw: RawKnowledge): VizKnowledge {
  const nodes: VizKNode[] = raw.nodes.map((n) => ({ id: n.id, label: n.title, group: groupOf(n), folder: n.folder, status: n.status, degree: 0, pos: [0, 0, 0] as Vec3, detail: null }));
  const edges: VizKEdge[] = raw.edges.map((e) => ({ a: e.from, b: e.to, kind: "link", count: e.count }));
  const books = nodes.filter((n) => n.group === "book");
  const bySurname = books.map((b) => ({ id: b.id, re: new RegExp(`\\b${escapeRe(surnameOf(b.label))}\\b`) }));
  const byTitle = nodes.filter((n) => n.group !== "book" && n.group !== "template" && n.label.length >= 8).map((n) => ({ id: n.id, re: new RegExp(`\\b${escapeRe(n.label)}\\b`, "i") }));
  const seen = new Set<string>();
  const nameEdge = (a: number, b: number) => { const k = `${a}>${b}`; if (!seen.has(k)) { seen.add(k); edges.push({ a, b, kind: "names", count: 1 }); } };
  // Research documents (the project's own evaluations), keyed by their document path.
  const familyNode = new Map<string, number>();
  for (const f of data.priorEvidence.families) {
    const id = nodes.length;
    nodes.push({ id, label: f.title, group: "family", folder: f.doc, status: null, degree: 0, pos: [0, 0, 0] as Vec3, detail: f.gateVerdict });
    familyNode.set(f.doc, id);
  }
  for (const k of data.knowledgeConflicts) {
    const id = nodes.length;
    nodes.push({ id, label: k.id, group: "conflict", folder: "", status: null, degree: 0, pos: [0, 0, 0] as Vec3, detail: k.topic });
    for (const p of k.positions) {
      for (const b of bySurname) if (b.re.test(p.holder)) nameEdge(id, b.id);
      for (const t of byTitle) if (t.re.test(p.holder)) nameEdge(id, t.id);
      const fam = familyNode.get(p.file);
      if (fam !== undefined) nameEdge(id, fam);
    }
  }
  const pairs: [number, number][] = edges.map((e) => [e.a, e.b]);
  const pos = forceLayout(nodes.length, pairs);
  const neighbours = Array.from({ length: nodes.length }, () => new Set<number>());
  for (const e of edges) { neighbours[e.a].add(e.b); neighbours[e.b].add(e.a); }
  nodes.forEach((n, i) => { n.pos = pos[i]; n.degree = neighbours[i].size; });
  const vault = nodes.filter((n) => n.id < raw.nodes.length);
  return {
    nodes,
    edges,
    meta: {
      notes: raw.nodes.length,
      linkEdges: edges.filter((e) => e.kind === "link").length,
      nameEdges: edges.filter((e) => e.kind === "names").length,
      unresolved: raw.meta.unresolvedLinks,
      draft: vault.filter((n) => n.status === "draft").length,
      unverified: vault.filter((n) => n.status === "unverified").length,
      noStatus: vault.filter((n) => n.status === null).length,
      conflicts: data.knowledgeConflicts.length,
      families: data.priorEvidence.families.length,
    },
  };
}

export function buildViz(data: DeepResearchData, raw: RawKnowledge): VizPayload {
  const { order, anchors } = chronological(data);
  const chronoOfIndex = new Array<number>(order.length);
  order.forEach((orig, c) => { chronoOfIndex[orig] = c; });
  return {
    tfs: [...VIZ_TFS],
    anchors,
    chronoOfIndex,
    metrics: METRICS.map((m) => buildMetric(data, m, order)),
    corr: buildCorr(data, order),
    markets: buildMarkets(data),
    radar: buildRadar(data),
    radarDays: data.census.days,
    knowledge: buildKnowledge(data, raw),
    cutDate: data.meta.cutUtc.slice(0, 10),
  };
}

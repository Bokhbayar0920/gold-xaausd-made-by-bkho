// Research Terminal (3D/2D charts on /research/deep): every drawn number must trace to the reviewed P4 display copy or to a
// vault note link; missing stays missing; nothing is smoothed, scored or invented. These tests need only committed files
// (the vault itself is not in the repository, so its drift cannot be tested here; per-note hashes are recorded instead).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildVaultGraph, linkTarget } from "../evaluation/deep-web/knowledge-graph.mts";
import { BAR_DIMS, SURFACE_DIMS, buildBars, buildRadar, buildSurface, divergingColor, heightOf, niceTicks, rampColor } from "../lib/deep-viz-geometry.ts";
import { forceLayout } from "../lib/deep-viz-layout.ts";
import { CORR_TFS, CORR_WINDOWS, METRICS, RADAR_MODULES, RADAR_STATUSES, VIZ_TFS, buildViz, type RawKnowledge } from "../lib/deep-viz.ts";
import { CHARTS, TEXT, describeHit, type Tx } from "../lib/deep-terminal-text.ts";
import { PANEL_TEXT, lbl, pt, val } from "../lib/deep-panel-text.ts";
import * as dview from "../lib/deep-research-view.ts";
import type { DeepResearchData } from "../lib/deep-research-types.ts";

const url = (p: string) => new URL(`../${p}`, import.meta.url);
const text = (p: string) => readFileSync(url(p), "utf8");
const data = JSON.parse(text("lib/deep-research-data.json")) as DeepResearchData;
const rawK = JSON.parse(text("lib/deep-knowledge-data.json")) as RawKnowledge & { meta: Record<string, unknown>; nodes: (RawKnowledge["nodes"][number] & { sha256: string })[] };
const viz = buildViz(data, rawK);
const ordered = viz.anchors.map((a) => data.anchors[a.index]);

describe("V1 surface values are the report's own numbers", () => {
  it("lists the fixed times chronologically and maps every original index back", () => {
    assert.equal(viz.anchors.length, data.anchors.length);
    for (let i = 1; i < viz.anchors.length; i++) assert.ok(viz.anchors[i - 1].iso < viz.anchors[i].iso);
    viz.chronoOfIndex.forEach((c, orig) => assert.equal(viz.anchors[c].index, orig));
    assert.equal(viz.anchors.filter((a) => !a.yearEnd).length, 5, "14 year-ends plus 5 event dates");
  });
  it("every cell equals the source fact, or is null when the section has no facts or the fact is absent", () => {
    for (const def of METRICS) {
      const m = viz.metrics.find((x) => x.id === def.id)!;
      ordered.forEach((a, r) => VIZ_TFS.forEach((tf, c) => {
        const sec = (a[def.module] as Record<string, { facts: Record<string, unknown> | null }>)[tf];
        let want: unknown = sec?.facts ?? null;
        for (const k of def.path) want = want && typeof want === "object" ? (want as Record<string, unknown>)[k] : undefined;
        assert.equal(m.values[r][c], typeof want === "number" ? want : null, `${def.id} ${a.asOfUtc} ${tf}`);
      }));
    }
  });
  it("has real holes (M15 and M30 are not covered in early years) and they stay null", () => {
    const m = viz.metrics.find((x) => x.id === "rsi14")!;
    assert.ok(m.values.flat().some((v) => v === null), "expected holes");
    assert.ok(m.values.flat().some((v) => v !== null));
    const early = m.values[0];
    assert.equal(early[0], null, "M15 at the earliest time is missing, not filled");
  });
  it("domains cover every value and fixed domains are the indicator's own range", () => {
    for (const m of viz.metrics) for (const v of m.values.flat()) if (v !== null) assert.ok(v >= m.lo - 1e-9 && v <= m.hi + 1e-9, `${m.id} ${v} outside ${m.lo}..${m.hi}`);
    const rsi = viz.metrics.find((x) => x.id === "rsi14")!;
    assert.deepEqual([rsi.lo, rsi.hi], [0, 100]);
    const adx = viz.metrics.find((x) => x.id === "adx14")!;
    assert.equal(adx.lo, 0);
  });
  it("offers no price level as a measure", () => {
    const banned = /^(close|ema20|ema50|atr14|macd|open|high|low|bid|ask|price)/i;
    const allowed = new Set(["rsi14", "stochK14", "adx14", "plusDi14", "minusDi14", "bollPctB", "bollBandwidth", "atrPctOfClose", "roc10Pct", "ema20MinusEma50InAtr", "closeMinusEma50InAtr", "volatilityPercentile", "tickVolumeCorr"]);
    assert.deepEqual(new Set(METRICS.map((m) => m.id)), allowed, "the measure list is a reviewed allowlist (ratios, percentages and indicator values only)");
    void banned;
    for (const m of METRICS) for (const k of m.path) assert.ok(!/^(close|ema20|ema50|atr14|macdLine|macdHist|spreadRecorded)$/.test(k), k);
  });
});

describe("V2 surface geometry has one vertex per real value and no filled holes", () => {
  for (const def of METRICS) {
    it(`${def.id}: vertices = values, heights linear, faces only between four real corners`, () => {
      const m = viz.metrics.find((x) => x.id === def.id)!;
      const rows = viz.anchors.map((_, i) => i);
      const mesh = buildSurface(m, null, rows);
      const real = m.values.flat().filter((v) => v !== null).length;
      assert.equal(mesh.cells.length, real);
      assert.equal(mesh.positions.length, real * 3);
      assert.equal(mesh.holes.length, rows.length * VIZ_TFS.length - real);
      mesh.cells.forEach(([r, c], i) => {
        const v = m.values[rows[r]][c];
        assert.ok(v !== null);
        assert.ok(Math.abs(mesh.positions[i * 3 + 1] - heightOf(v as number, m)) < 1e-5);
      });
      const at = new Map(mesh.cells.map(([r, c], i) => [`${r},${c}`, i]));
      let quads = 0;
      for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < VIZ_TFS.length - 1; c++) if ([`${r},${c}`, `${r + 1},${c}`, `${r},${c + 1}`, `${r + 1},${c + 1}`].every((k) => at.has(k))) quads++;
      assert.equal(mesh.indices.length, quads * 6);
      for (const ix of mesh.indices) assert.ok(ix < real);
      for (const [r, c] of mesh.holes) assert.equal(m.values[rows[r]][c], null);
    });
  }
  it("the same surface from a subset of times uses the same numbers", () => {
    const m = viz.metrics.find((x) => x.id === "adx14")!;
    const yearEnds = viz.anchors.map((a, i) => (a.yearEnd ? i : -1)).filter((i) => i >= 0);
    const mesh = buildSurface(m, null, yearEnds);
    mesh.cells.forEach(([r, c], i) => assert.ok(Math.abs(mesh.positions[i * 3 + 1] - heightOf(m.values[yearEnds[r]][c] as number, m)) < 1e-5));
    assert.ok(SURFACE_DIMS.width > 0 && SURFACE_DIMS.depth > 0);
  });
  it("colours come from the colour measure, and grey where it has no value", () => {
    const h = viz.metrics.find((x) => x.id === "adx14")!, c = viz.metrics.find((x) => x.id === "tickVolumeCorr")!;
    const mesh = buildSurface(h, c, viz.anchors.map((_, i) => i));
    mesh.cells.forEach(([r, col], i) => {
      const cv = c.values[r][col];
      const rgb = [mesh.colors[i * 3], mesh.colors[i * 3 + 1], mesh.colors[i * 3 + 2]];
      if (cv === null) assert.deepEqual(rgb.map((x) => Math.round(x * 100)), [35, 40, 50]);
      else divergingColor(cv / c.hi).forEach((x, k) => assert.ok(Math.abs(x - rgb[k]) < 1e-5));
    });
  });
  it("ramps and ticks are well formed", () => {
    for (const t of [0, 0.3, 1]) { const c = rampColor(t); assert.ok(c.every((x) => x >= 0 && x <= 1)); }
    const t = niceTicks(0, 100, 4);
    assert.equal(t[0], 0); assert.ok(t.every((x, i) => i === 0 || Math.abs(x - t[i - 1] - (t[1] - t[0])) < 1e-9) && t[t.length - 1] <= 100);
    assert.ok(niceTicks(-3.4995, 3.4995, 4).includes(0));
  });
});

describe("V3 correlation matrix", () => {
  it("every bar is the report's correlation; a missing window has no bar value", () => {
    ordered.forEach((a, r) => CORR_TFS.forEach((tf, ti) => {
      const sec = a.intermarket[tf];
      const list = ((sec.facts as Record<string, unknown> | null)?.correlations ?? []) as { window: number; corr: number; previousWindowCorr?: number }[];
      CORR_WINDOWS.forEach((w, wi) => {
        const src = list.find((x) => x.window === w);
        const got = viz.corr[r][ti].windows[wi];
        if (!src) assert.equal(got, null);
        else { assert.equal(got?.corr, src.corr); assert.equal(got?.previous, src.previousWindowCorr ?? null); }
      });
    }));
    const bars = buildBars(viz.corr[9]);
    assert.equal(bars.length, CORR_TFS.length * CORR_WINDOWS.length);
    bars.forEach((b) => { const w = viz.corr[9][b.row].windows[b.col]; assert.equal(b.value, w ? w.corr : null); assert.ok(Math.abs(b.height - (w ? w.corr * BAR_DIMS.height : 0)) < 1e-9); });
  });
  it("lists markets with the registry's own states and reasons, and only gold and silver as pairable", () => {
    const by = Object.fromEntries(viz.markets.map((m) => [m.id, m]));
    assert.equal(by.XAUUSD.state, "present");
    assert.equal(by.XAGUSD.state, "present");
    for (const id of ["EURUSD", "GBPUSD", "USDJPY"]) { assert.equal(by[id].state, "excluded"); assert.ok(by[id].reason.length > 10); }
    assert.equal(by["Broad dollar index"].state, "withheld-terms");
    assert.ok(viz.markets.filter((m) => m.state === "present").length === 2);
    for (const m of viz.markets.filter((x) => x.state === "absent")) assert.match(m.reason, /not in the data/);
    const reg = new Map(data.registry.sources.map((s) => [s.id, s.reason]));
    assert.equal(by.EURUSD.reason, reg.get("eurusd-h1"));
  });
});

describe("V4 coverage radar is the census, not a score", () => {
  it("per-module counts equal the census status days, summed over timeframes, and every status is kept apart", () => {
    for (const r of viz.radar) {
      let want = 0;
      for (const [k, by] of Object.entries(data.census.statusDays)) if (k === r.module || k.startsWith(r.module + "/")) want += Object.values(by).reduce((x, y) => x + y, 0);
      assert.equal(r.total, want, r.module);
      assert.equal(Object.values(r.counts).reduce((x, y) => x + y, 0), r.total);
    }
    assert.deepEqual(viz.radar.map((r) => r.module), [...RADAR_MODULES]);
    assert.equal(viz.radar.find((r) => r.module === "fundamental")!.counts["withheld-terms"], data.census.days);
  });
  it("spoke shares are count/total and there is no combined completeness figure", () => {
    const sp = buildRadar(viz.radar, RADAR_STATUSES);
    sp.forEach((s, i) => RADAR_STATUSES.forEach((st) => assert.equal(s.shares[st], viz.radar[i].counts[st] / viz.radar[i].total)));
    assert.deepEqual(Object.keys(sp[0].shares), [...RADAR_STATUSES]);
    const src = text("lib/deep-viz.ts") + text("lib/deep-viz-geometry.ts");
    assert.doesNotMatch(src, /completeness|weighted/i);
  });
});

describe("V5 knowledge network draws only real notes and real links", () => {
  const K = viz.knowledge;
  it("vault nodes and links are exactly the exported ones; the nine book records are present", () => {
    assert.equal(K.nodes.filter((n) => n.id < rawK.nodes.length).length, rawK.nodes.length);
    assert.equal(K.edges.filter((e) => e.kind === "link").length, rawK.edges.length);
    rawK.edges.forEach((e, i) => { assert.equal(K.edges[i].a, e.from); assert.equal(K.edges[i].b, e.to); });
    assert.equal(K.nodes.filter((n) => n.group === "book").length, 9);
    for (const n of K.nodes.filter((x) => x.id < rawK.nodes.length)) assert.equal(n.label, rawK.nodes[n.id].title);
  });
  it("project nodes are the report's own conflicts and research documents", () => {
    assert.equal(K.nodes.filter((n) => n.group === "conflict").length, data.knowledgeConflicts.length);
    assert.deepEqual(K.nodes.filter((n) => n.group === "conflict").map((n) => n.label), data.knowledgeConflicts.map((k) => k.id));
    assert.deepEqual(K.nodes.filter((n) => n.group === "family").map((n) => n.label), data.priorEvidence.families.map((f) => f.title));
  });
  it("each conflict-to-note edge is justified by the conflict record's own words", () => {
    const names = K.edges.filter((e) => e.kind === "names");
    assert.ok(names.length > 0);
    for (const e of names) {
      const k = data.knowledgeConflicts.find((x) => x.id === K.nodes[e.a].label)!;
      const t = K.nodes[e.b];
      const holders = k.positions.map((p) => p.holder).join(" | ");
      const files = k.positions.map((p) => p.file);
      if (t.group === "family") assert.ok(files.includes(t.folder), `${k.id} names the document ${t.folder}`);
      else if (t.group === "book") assert.match(holders, new RegExp(`\\b${t.label.split(" - ")[0].split(/\s+/).pop()}\\b`));
      else assert.ok(holders.toLowerCase().includes(t.label.toLowerCase()), `${k.id} names the note ${t.label}`);
    }
    for (const id of ["K4-indicator-lengths", "K6-clock", "K8-vault-draft"]) {
      const node = K.nodes.find((n) => n.label === id)!;
      assert.equal(K.edges.filter((e) => e.kind === "names" && e.a === node.id).length, 0, `${id} names no note, so it gets no edge`);
    }
  });
  it("edges join existing nodes, degrees count distinct neighbours, status is the note's own", () => {
    const ids = new Set(K.nodes.map((n) => n.id));
    for (const e of K.edges) { assert.ok(ids.has(e.a) && ids.has(e.b)); assert.notEqual(e.a, e.b); }
    const nb = K.nodes.map(() => new Set<number>());
    for (const e of K.edges) { nb[e.a].add(e.b); nb[e.b].add(e.a); }
    K.nodes.forEach((n, i) => assert.equal(n.degree, nb[i].size));
    for (const n of K.nodes.filter((x) => x.id < rawK.nodes.length)) assert.equal(n.status, rawK.nodes[n.id].status);
    assert.equal(K.meta.unresolved, rawK.meta.unresolvedLinks);
  });
  it("the layout is deterministic and finite, and carries no value", () => {
    const again = buildViz(data, rawK).knowledge;
    assert.deepEqual(again.nodes.map((n) => n.pos), K.nodes.map((n) => n.pos));
    for (const n of K.nodes) for (const c of n.pos) assert.ok(Number.isFinite(c) && Math.abs(c) <= 1.31);
    const a = forceLayout(10, [[0, 1], [1, 2]], 1), b = forceLayout(10, [[0, 1], [1, 2]], 1);
    assert.deepEqual(a, b);
  });
  it("exported notes carry only titles, folders, status, tags and hashes (no note text, no absolute path, no research paths)", () => {
    const raw = text("lib/deep-knowledge-data.json");
    assert.doesNotMatch(raw, /research\/(reports|data|src)\//);
    assert.doesNotMatch(raw, /[A-Za-z]:[\\/]/);
    for (const n of rawK.nodes) { assert.deepEqual(Object.keys(n).sort(), ["bookRecord", "folder", "id", "sha256", "status", "tags", "template", "title", "type"]); assert.match(n.sha256, /^[0-9a-f]{64}$/); }
  });
});

describe("V6 the vault parser reads only real wikilinks", () => {
  const files = [
    { path: "Books/A - One.md", text: "---\ntype: book\nstatus: draft   # unverified | draft\ntags: [x, y]\n---\nSee [[B - Two|alias]], [[B - Two#Heading]] and ![[C]] and [[Missing Note]] and `[[C]]`.\n```\n[[B - Two]]\n```\n" },
    { path: "Notes/B - Two.md", text: "links [[A - One]] and [[Dup]]" },
    { path: "Notes/C.md", text: "plain" },
    { path: "X/Dup.md", text: "d" },
    { path: "Y/Dup.md", text: "d" },
    { path: "Books/README.md", text: "r" },
  ];
  const g = buildVaultGraph(files);
  it("resolves aliases, headings and embeds; skips code; counts unresolved and ambiguous links without drawing them", () => {
    assert.equal(linkTarget("B - Two#Heading|alias"), "B - Two");
    const id = (t: string) => g.nodes.find((n) => n.title === t)!.id;
    const has = (a: string, b: string) => g.edges.find((e) => e.from === id(a) && e.to === id(b));
    assert.equal(has("A - One", "B - Two")?.count, 2);
    assert.ok(has("A - One", "C"));
    assert.ok(has("B - Two", "A - One"));
    assert.equal(g.meta.unresolvedLinks, 1);
    assert.equal(g.meta.ambiguousLinks, 1);
    assert.equal(g.edges.length, 3);
  });
  it("strips frontmatter comments, marks book records (not the README) and keeps a hash per note", () => {
    const a = g.nodes.find((n) => n.title === "A - One")!;
    assert.equal(a.status, "draft");
    assert.deepEqual(a.tags, ["x", "y"]);
    assert.equal(a.bookRecord, true);
    assert.equal(g.nodes.find((n) => n.title === "README")!.bookRecord, false);
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
  });
});

describe("V7 the terminal is fully bilingual", () => {
  const shape = (v: unknown, path = ""): string[] => {
    if (typeof v === "function") return [`${path}:fn`];
    if (typeof v === "string") return [`${path}:str`];
    if (Array.isArray(v)) return v.flatMap((x, i) => shape(x, `${path}[${i}]`));
    if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => shape(x, `${path}.${k}`));
    return [`${path}:other`];
  };
  it("English and Mongolian have identical keys", () => assert.deepEqual(shape(TEXT.en), shape(TEXT.mn)));
  it("every Mongolian string is real Mongolian text, not a copy of the English", () => {
    const allowSame = new Set(["3D", "2D", "Timeframe", "RSI(14)", "ADX(14)", "+DI(14)", "−DI(14)", "ROC(10), %", "Census", "Σ"]);
    const walk = (a: unknown, b: unknown, path: string) => {
      if (typeof a === "string" && typeof b === "string") {
        assert.ok(b.length > 0, path);
        if (!allowSame.has(a)) assert.notEqual(a, b, `${path} is not translated`);
        if (a.length > 24) assert.match(b, /[Ѐ-ӿ]/, `${path} has no Cyrillic`);
      } else if (Array.isArray(a) && Array.isArray(b)) a.forEach((x, i) => walk(x, b[i], `${path}[${i}]`));
      else if (a && typeof a === "object" && b && typeof b === "object") for (const k of Object.keys(a)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    };
    walk(TEXT.en, TEXT.mn, "tx");
  });
  it("every chart, metric, module, status and group has a label in both languages", () => {
    for (const l of ["en", "mn"] as const) {
      const t: Tx = TEXT[l];
      for (const c of CHARTS) for (const o of [t.chartNames, t.chartShort, t.chartBlurb, t.chartNote, t.stageLabel]) assert.ok(o[c], `${l} ${c}`);
      for (const m of METRICS) assert.ok(t.metrics[m.id], `${l} ${m.id}`);
      for (const m of RADAR_MODULES) assert.ok(t.modules[m]);
      for (const s of RADAR_STATUSES) assert.ok(t.status[s]);
      for (const g of new Set(viz.knowledge.nodes.map((n) => n.group))) assert.ok(t.groups[g], `${l} ${g}`);
      for (const s of ["present", "excluded", "withheld-terms", "absent"] as const) assert.ok(t.market[s]);
    }
  });
  it("tooltips are built from the source numbers in both languages", () => {
    const opts = { heightMetric: "rsi14", colourMetric: null, corrAnchor: 9 };
    const m = viz.metrics.find((x) => x.id === "rsi14")!;
    const r = viz.anchors.length - 1, c = 5;
    const v = m.values[r][c] as number;
    for (const l of ["en", "mn"] as const) {
      const s = describeHit({ chart: "surface", row: r, col: c }, viz, TEXT[l], opts);
      assert.ok(s.includes(String(Number(v.toFixed(4)))), s);
      assert.ok(s.includes(viz.anchors[r].date));
      const hole = describeHit({ chart: "surface", row: 0, col: 0 }, viz, TEXT[l], opts);
      assert.ok(!/NaN|undefined/.test(hole + s));
      const cs = describeHit({ chart: "correlation", row: 0, col: 0 }, viz, TEXT[l], opts);
      assert.ok(cs.includes(String(viz.corr[9][0].windows[0]!.corr)), cs);
      assert.ok(describeHit({ chart: "knowledge", node: 0 }, viz, TEXT[l], opts).includes(viz.knowledge.nodes[0].label));
      assert.ok(describeHit({ chart: "radar", module: 0, status: "ok" }, viz, TEXT[l], opts).includes("%"));
    }
  });
});

describe("V7b the eight-analysis panel labels are bilingual and carry no lean vocabulary", () => {
  it("every panel label exists in both languages, is non-empty and is translated", () => {
    const keys = Object.keys(PANEL_TEXT.en) as (keyof typeof PANEL_TEXT.en)[];
    assert.deepEqual(Object.keys(PANEL_TEXT.mn).sort(), keys.slice().sort());
    for (const k of keys) {
      const en = pt("en", k, "1", "2", "3", "4"), mn = pt("mn", k, "1", "2", "3", "4");
      assert.ok(en.length > 0 && mn.length > 0, k);
      assert.doesNotMatch(en + mn, /NaN|undefined/, k);
      if (en.length > 24) assert.match(mn, /[Ѐ-ӿ]/, `${k} has no Cyrillic`);
    }
  });
  it("the templates keep their numbers in both languages", () => {
    for (const l of ["en", "mn"] as const) {
      assert.ok(pt(l, "conflictsMeta", 3, 2).includes("3") && pt(l, "conflictsMeta", 3, 2).includes("2"));
      assert.ok(pt(l, "censusLine", 3643, 3790, 0).includes("3643") && pt(l, "censusLine", 3643, 3790, 0).includes("3790"));
      assert.ok(pt(l, "snapshotAt", "2019-12-31 19:00 UTC").includes("2019-12-31 19:00 UTC"));
    }
  });
  it("every row label the view builds is translated, except formula names that stay as written", () => {
    const keep = new Set(["RSI(14)", "ADX(14)", "ROC(10), %", "Bollinger %b", "+DI(14) / −DI(14)"]);
    const labels = new Set<string>();
    for (const a of data.anchors) {
      for (const tb of [dview.technicalTable(a), dview.regimeTable(a), dview.volumeTable(a), dview.microstructureTable(a)]) for (const r of tb.rows) labels.add(r.label);
      for (const v of [dview.fundamentalView(a), dview.sentimentView(a)]) for (const r of v.rows) labels.add(r.label);
      for (const r of dview.integrityRows(a, data.meta.cutUtc)) labels.add(r.label);
    }
    assert.ok(labels.size > 30);
    for (const l of labels) {
      assert.equal(lbl("en", l), l);
      if (!keep.has(l)) assert.notEqual(lbl("mn", l), l, `${l} has no Mongolian label`);
    }
  });
  it("value words and flags are translated, numbers and unknown text pass through unchanged", () => {
    assert.equal(val("mn", "yes"), "тийм");
    assert.equal(val("mn", "missing"), "дутуу");
    assert.equal(val("mn", "n/a / 1.2 / n/a"), "байхгүй / 1.2 / байхгүй");
    assert.equal(val("mn", "0.4521"), "0.4521");
    assert.equal(val("mn", "HH / HL"), "HH / HL");
    assert.equal(val("en", "yes"), "yes");
    assert.match(val("mn", "STALE: the latest verified report is 12 days old at this time."), /12/);
    assert.match(val("mn", "No verified report is available at this time."), /[Ѐ-ӿ]/);
  });
  it("the panel text carries no lean, score, signal or outcome vocabulary", () => {
    const body = JSON.stringify(Object.values(PANEL_TEXT.en).map((v) => (typeof v === "function" ? v("1", "2", "3", "4") : v)));
    assert.doesNotMatch(body, /\b(bullish|bearish|buy|sell|long bias|short bias|win ?rate|profit|backtest result)\b/i);
    assert.doesNotMatch(body, /\b(lean|score)s?\b/i);
  });
  it("the legend words are in the terminal dictionary, not hard-coded in the component", () => {
    assert.doesNotMatch(text("components/research/terminal/ResearchTerminal.tsx"), /lang === "mn" \?/);
    for (const l of ["en", "mn"] as const) { assert.ok(TEXT[l].legend.corrTitle); assert.ok(TEXT[l].legend.ring); }
  });
});

describe("V8 shipped chart code keeps the integrity boundaries", () => {
  const files = ["components/research/terminal/ResearchTerminal.tsx", "components/research/terminal/Chart2D.tsx", "components/research/terminal/FloatingNav.tsx", "components/research/terminal/DeepHero.tsx", "components/research/terminal/L.tsx", "components/research/terminal/scene3d.ts", "lib/deep-viz.ts", "lib/deep-viz-geometry.ts", "lib/deep-viz-layout.ts", "lib/deep-terminal-text.ts", "lib/deep-panel-text.ts", "lib/deep-viz-server.ts"];
  it("never imports research code or the full report copy into client code", () => {
    for (const f of files) {
      const t = text(f);
      assert.doesNotMatch(t, /from\s+["'](@\/research\/|\.\.?\/(\.\.\/)*research\/)/, f);
      assert.doesNotMatch(t, /research\/(reports|data|src)\//, f);
      if (/^["']use client["']/.test(t) || f.includes("scene3d")) assert.doesNotMatch(t, /deep-research-data|deep-knowledge-data|deep-viz-server/, `${f} must not load the data files`);
    }
    assert.match(text("lib/deep-viz-server.ts"), /import "server-only"/);
  });
  it("generates no data: no random values, no network, no storage", () => {
    for (const f of files) {
      const t = text(f);
      assert.doesNotMatch(t, /Math\.random|crypto\.getRandomValues/, f);
      assert.doesNotMatch(t, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|sendBeacon/, f);
    }
  });
  it("the scene only decorates: its single random source is a fixed-seed generator for the background particles", () => {
    const t = text("components/research/terminal/scene3d.ts");
    assert.match(t, /seed = 7/);
    assert.match(t, /decoration: drifting particles \(not data\)/);
  });
  it("animation never writes a data height: position buffers of data meshes are built once", () => {
    const t = text("components/research/terminal/scene3d.ts");
    const surface = t.slice(t.indexOf("function surfaceContent"), t.indexOf("function barsContent"));
    assert.doesNotMatch(surface, /position\)\.needsUpdate|setY\(|\.scale\.y/, "surface heights are never animated");
    const bars = t.slice(t.indexOf("function barsContent"), t.indexOf("function networkContent"));
    assert.equal((bars.match(/scale\.y/g) ?? []).length, 3, "bars are scaled once at build (value bar, hole outline, hole hit box)");
  });
  it("the page payload carries no raw fact keys or price levels", () => {
    const json = JSON.stringify(viz);
    for (const k of ["ema20", "ema50", "atr14", "macdLine", "macdHist", "spreadRecorded", "close\"", "barOpenUtc", "reportSha256"]) assert.ok(!json.includes(`"${k.replace('"', "")}"`), k);
    assert.doesNotMatch(json, /research\/(reports|data|src)\//);
    assert.ok(json.length < 400_000, `payload ${json.length} bytes`);
  });
  it("the stylesheet reuses the app's colour tokens and respects reduced motion", () => {
    const css = text("app/research/deep/deep-terminal.css");
    assert.match(css, /prefers-reduced-motion: reduce/);
    assert.match(css, /var\(--color-info\)/);
    assert.match(css, /var\(--color-gold\)/);
    assert.doesNotMatch(css, /var\(--color-(bull|bear)\)/, "no bull/bear colours");
  });
});

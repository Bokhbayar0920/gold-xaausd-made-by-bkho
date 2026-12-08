// Deep Research Analysis on the web: the page shows a fixed, reviewed projection of the committed P4 report. These tests never skip:
// they need only committed files. They pin the projection to its source, keep price levels and research paths out of shipped
// files, and check what the view model shows for all 19 anchors (missing and withheld stay visible, nothing is invented).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { normText, sha256 } from "../research/src/meta.mts";
import { FACT_ALLOW, cleanText, pick, projectForWeb, serialize } from "../research/deep/export-web.mts";
import * as view from "../lib/deep-research-view.ts";
import type { DeepResearchData } from "../lib/deep-research-types.ts";

const url = (p: string) => new URL(`../${p}`, import.meta.url);
const text = (p: string) => readFileSync(url(p), "utf8");
const reportText = text("research/reports/deep-p4-historical-snapshots.json");
const report = JSON.parse(reportText) as Record<string, unknown>;
const registry = JSON.parse(text("research/reports/deep-source-registry.json")) as Record<string, unknown>;
const dataText = text("lib/deep-research-data.json");
const data = JSON.parse(dataText) as DeepResearchData;
const CUT = "2024-05-12";

const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
};
const keysDeep = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
};

describe("W1 the page data is a projection of the committed report, and cannot drift", () => {
  it("equals a fresh projection of the committed report and registry (objects, so line endings cannot matter)", () => {
    assert.deepEqual(data, JSON.parse(JSON.stringify(projectForWeb(report, registry, reportText))));
  });
  it("is serialised as the exporter writes it, and records the report's LF-normalised hash", () => {
    assert.equal(normText(dataText), normText(serialize(projectForWeb(report, registry, reportText))));
    assert.equal(data.meta.reportSha256, sha256(normText(reportText)));
    assert.equal(data.anchors.length, data.meta.anchorCount);
    assert.equal(data.anchors.length, 19);
  });
  it("every anchor is a report anchor, in the report's order, at or before the cut", () => {
    assert.deepEqual(data.anchors.map((a) => a.asOfUtc), (report.anchors as { asOfUtc: string }[]).map((a) => a.asOfUtc));
    for (const a of data.anchors) assert.ok(Date.parse(a.asOfUtc) < Date.parse(`${CUT}T00:00:00Z`), a.asOfUtc);
    assert.equal(data.meta.cutUtc, "2024-05-12T00:00:00.000Z");
  });
  it("the census sums are consistent: every section's status days add up to the days counted", () => {
    const c = data.census;
    assert.equal(c.days, 3790);
    for (const [key, byStatus] of Object.entries(c.statusDays)) assert.equal(Object.values(byStatus).reduce((a, b) => a + b, 0), c.days, key);
    assert.ok(c.daysWithAnyConflict <= c.days);
    assert.equal(c.integrityFailures, 0);
    for (const v of Object.values(c.conflictDays)) assert.ok(v <= c.days);
  });
});

describe("W2 the export is an allowlist: price levels and research paths never reach a shipped file", () => {
  it("pick copies only listed keys, recursively and through arrays", () => {
    const out = pick({ a: 1, secret: 2, n: { x: 1, y: 2 }, list: [{ k: 1, z: 9 }] }, { a: true, n: { x: true }, list: { k: true } });
    assert.deepEqual(out, { a: 1, n: { x: 1 }, list: [{ k: 1 }] });
  });
  it("no absolute price level or raw spread value is in the page data", () => {
    const banned = ["close", "ema20", "ema50", "atr14", "macdLine", "macdHist", "refused"];
    const keys = keysDeep(data.anchors.map((a) => [a.technical, a.regime, a.volume, a.microstructure, a.intermarket, a.fundamental, a.sentiment, a.quantitative]));
    for (const b of banned) assert.equal(keys.has(b), false, b);
    for (const a of data.anchors) for (const s of Object.values(a.microstructure)) if (s.facts) assert.equal("spread" in s.facts, false);
    for (const a of data.anchors) for (const s of Object.values(a.regime)) if (s.facts) assert.equal("value" in (s.facts.spread as object ?? {}), false);
    for (const mod of Object.keys(FACT_ALLOW)) for (const k of ["close", "ema20", "ema50", "atr14", "macdLine", "macdHist"]) assert.equal(JSON.stringify(FACT_ALLOW[mod]).includes(`"${k}"`), false, `${mod}.${k}`);
  });
  it("cleanText drops a research output directory prefix and keeps the file name", () => {
    assert.equal(cleanText("see research/reports/evaluation.json and research/data/raw/H1.json"), "see evaluation.json and raw/H1.json");
    assert.equal(cleanText("docs/research/deep-data-sources-study.md"), "docs/research/deep-data-sources-study.md");
  });
  it("no research output or source path appears in the data, the view model, the components or the page", () => {
    for (const [name, t] of [["data", dataText], ["view", text("lib/deep-research-view.ts")], ["types", text("lib/deep-research-types.ts")], ["loader", text("lib/deep-research-data.ts")],
      ["component", text("components/research/DeepResearch.tsx")], ["page", text("app/research/deep/page.tsx")]] as const)
      assert.doesNotMatch(t, /research\/(reports|data|src)/, name);
  });
  it("the page imports no research module; the data module is server-only; the component is a server component", () => {
    assert.match(text("lib/deep-research-data.ts"), /^import "server-only";/m);
    assert.doesNotMatch(text("components/research/DeepResearch.tsx"), /^["']use client["']/m);
    assert.doesNotMatch(text("app/research/deep/page.tsx"), /["']use client["']/);
    for (const f of ["lib/deep-research-data.ts", "lib/deep-research-view.ts", "components/research/DeepResearch.tsx", "app/research/deep/page.tsx"])
      assert.doesNotMatch(text(f), /from\s+["'](@\/research\/|(\.\.\/)+research\/)/, f);
    assert.doesNotMatch(text("app/research/deep/page.tsx"), /fetch\(|process\.env/);
  });
  it("the committed source registry statuses are carried unchanged", () => {
    const src = registry.sources as { id: string; status: string }[];
    assert.deepEqual(data.registry.sources.map((s) => [s.id, s.status]), src.map((s) => [s.id, s.status]));
  });
});

describe("W3 nothing after the as-of time, no lean words, no outcome statistics", () => {
  it("no snapshot string names a date after its as-of day, except the declared cut", () => {
    for (const a of data.anchors) {
      const asOf = a.asOfUtc.slice(0, 10);
      const body = { ...a, why: "" };
      for (const s of strings(body)) for (const d of s.match(/\d{4}-\d{2}-\d{2}/g) ?? []) assert.ok(d <= asOf || d === CUT, `${a.asOfUtc}: ${d} in "${s.slice(0, 80)}"`);
    }
  });
  it("the descriptive blocks, labels, components and page carry no lean, score, signal or outcome vocabulary", () => {
    const own = [text("lib/deep-research-view.ts"), text("components/research/DeepResearch.tsx"), text("app/research/deep/page.tsx")].join("\n");
    const snapshot = JSON.stringify([data.anchors, data.knownAbsent, data.quantitativeStandards]);
    for (const t of [own, snapshot]) {
      assert.doesNotMatch(t, /\b(bullish|bearish|buy|sell|long bias|short bias|win ?rate|profit|backtest result)\b/i);
      assert.doesNotMatch(t, /\b(lean|score)s?\b/i);
    }
    assert.equal(data.anchors.some((a) => "lean" in a || "score" in a || "signal" in a), false);
  });
  it("the prior-evidence quotes and verdicts carry no performance figure", () => {
    const t = JSON.stringify(data.priorEvidence);
    assert.doesNotMatch(t, /\b\d+(\.\d+)?\s?%|\bR\s?=\s?[-+]?\d|win ?rate|expectancy|sharpe/i);
  });
  it("the status colours carry no market meaning: no bull or bear token is used", () => {
    const own = [text("lib/deep-research-view.ts"), text("components/research/DeepResearch.tsx")].join("\n");
    assert.doesNotMatch(own, /\b(text|bg|border)-(bull|bear)\b|BiasTag/);
  });
});

describe("W4 the view model shows missing, withheld, stale and conflicts, and invents nothing", () => {
  const all = data.anchors.map((a, i) => ({ a, i }));
  it("parseAnchorIndex accepts only the report's own indexes and falls back otherwise", () => {
    const d = view.parseAnchorIndex(undefined, data);
    assert.equal(data.anchors[d].asOfUtc, view.DEFAULT_ASOF);
    for (const bad of ["abc", "-1", "19", "99", "007", "01", "1.5", " 3", "3 ", "", "1e1", ["1"], ["1", "2"], undefined]) assert.equal(view.parseAnchorIndex(bad as string, data), d, String(bad));
    for (let i = 0; i < 19; i++) assert.equal(view.parseAnchorIndex(String(i), data), i);
  });
  it("orders the anchors by time and keeps each one's report index", () => {
    const o = view.orderedAnchors(data);
    assert.equal(o.length, 19);
    for (let i = 1; i < o.length; i++) assert.ok(Date.parse(o[i - 1].anchor.asOfUtc) <= Date.parse(o[i].anchor.asOfUtc));
    for (const { index, anchor } of o) assert.equal(data.anchors[index], anchor);
  });
  it("formats UTC times without changing them", () => {
    assert.equal(view.utc("2019-12-31T19:00:00.000Z"), "2019-12-31 19:00 UTC");
    assert.equal(view.utc("2019-12-31T19:00:00Z"), "2019-12-31 19:00 UTC");
    assert.equal(view.utc(null), "unknown");
  });
  it("a timeframe with no closed bar shows 'missing' in every cell, never a number", () => {
    const early = data.anchors.find((a) => a.asOfUtc.startsWith("2010-12-31"))!;
    assert.equal(early.technical.M15.status, "missing");
    for (const build of [view.technicalTable, view.regimeTable, view.volumeTable, view.microstructureTable]) {
      const t = build(early);
      const col = t.columns.indexOf("M15");
      for (const r of t.rows) assert.deepEqual(r.cells[col], { text: "missing", absent: true }, r.label);
      assert.ok(t.notes.some((x) => x.tf === "M15"), "the reason is listed");
    }
  });
  it("no table, block or sentence for any anchor contains undefined, NaN, null or an object", () => {
    for (const { a } of all) {
      const parts: unknown[] = [view.technicalTable(a), view.regimeTable(a), view.volumeTable(a), view.microstructureTable(a), view.intermarketBlocks(a),
        view.fundamentalView(a), view.sentimentView(a), view.quantitativeView(a), view.conflictsView(a.conflicts), view.missingView(a), view.integrityRows(a, data.meta.cutUtc)];
      const flat = strings(parts).join("\n");
      assert.doesNotMatch(flat, /undefined|NaN|\bnull\b|\[object|Infinity/, a.asOfUtc);
      for (const m of view.MODULES) assert.ok(view.summaryText(view.moduleSummary(a, m)).length > 0, `${a.asOfUtc} ${m}`);
    }
  });
  it("fundamental is withheld at every anchor, says so, and shows no series", () => {
    for (const { a } of all) {
      const f = view.fundamentalView(a);
      assert.equal(f.status, "withheld-terms");
      assert.match(f.flag ?? "", /not cleared/);
      assert.ok(f.rows.some((r) => r.label === "Series shown" && /none/.test(r.value)));
      assert.ok(f.sources.length > 0 && f.sources.every((s) => s.registryStatus === "withheld-terms"));
      assert.ok(f.missing.length > 0);
    }
  });
  it("sentiment is flagged STALE exactly when the report marks its latest report stale, and absent otherwise", () => {
    let stale = 0, fresh = 0, none = 0;
    for (const { a } of all) {
      const v = view.sentimentView(a);
      const r = (a.sentiment.facts as { latestReport?: { stale?: boolean } } | null)?.latestReport;
      if (!r) { none++; assert.match(v.flag ?? "", /No verified report/); }
      else if (r.stale) { stale++; assert.match(v.flag ?? "", /^STALE/); }
      else { fresh++; assert.equal(v.flag, null); }
    }
    assert.ok(stale > 0 && none > 0 && fresh > 0, `stale ${stale}, none ${none}, fresh ${fresh}`);
  });
  it("conflicts are listed as the report lists them: same rules, same timeframes, none netted", () => {
    for (const { a } of all) {
      const v = view.conflictsView(a.conflicts);
      assert.deepEqual(v.map((c) => c.id), a.conflicts.map((c) => c.id));
      for (let i = 0; i < v.length; i++) assert.deepEqual(v[i].observed.map((o) => o.scope), Object.keys(a.conflicts[i].observed));
    }
    assert.ok(data.anchors.some((a) => a.conflicts.length > 0));
  });
  it("the source disagreements shown are the report's own, for the ids the anchor names", () => {
    for (const { a } of all) {
      const k = view.knowledgeConflictsFor(data, a.knowledgeConflictIds);
      assert.deepEqual(k.map((x) => x.id).sort(), [...new Set(a.knowledgeConflictIds)].sort());
      for (const x of k) assert.ok(x.positions.length >= 1 && x.treatment.length > 0, x.id);
    }
    assert.equal(data.knowledgeConflicts.length, 9);
  });
  it("missing items keep their text, grouped, with where they apply", () => {
    for (const { a } of all) {
      const m = view.missingView(a);
      assert.deepEqual(new Set(m.map((x) => x.text)), new Set(a.missing.map((x) => x.text)));
      for (const x of m) assert.ok(x.where.length > 0);
    }
  });
  it("quantitative values are shown as the report holds them, with the approximations named", () => {
    const a = data.anchors.find((x) => x.asOfUtc.startsWith("2019-12-31"))!;
    const q = view.quantitativeView(a);
    const raw = (a.quantitative.facts as { correlationUncertainty: { nEffApprox: number; interval95Approx: [number, number]; corr: number }[] }).correlationUncertainty;
    assert.equal(q.rows.length, raw.length);
    raw.forEach((r, i) => {
      assert.equal(q.rows[i].corr, r.corr.toFixed(3).replace("-", "\u2212"));
      assert.equal(q.rows[i].nEff, r.nEffApprox.toFixed(1).replace("-", "\u2212"));
      assert.equal(q.rows[i].interval, `${r.interval95Approx[0].toFixed(3).replace("-", "\u2212")} to ${r.interval95Approx[1].toFixed(3).replace("-", "\u2212")}`);
    });
    assert.match(text("lib/deep-panel-text.ts"), /blocked bootstrap was not run/i);
    assert.equal(data.quantitativeStandards.length > 0, true);
  });
  it("displayed technical numbers equal the report's numbers at the 2019-12-31 anchor (H1)", () => {
    const a = data.anchors.find((x) => x.asOfUtc.startsWith("2019-12-31"))!;
    const f = a.technical.H1.facts as { rsi14: number; adx14: number; structure: { highs: string; lows: string } };
    const t = view.technicalTable(a);
    const col = t.columns.indexOf("H1");
    const cell = (label: string) => t.rows.find((r) => r.label === label)!.cells[col].text;
    assert.equal(cell("RSI(14)"), f.rsi14.toFixed(1));
    assert.equal(cell("ADX(14)"), f.adx14.toFixed(1));
    assert.equal(cell("Swing highs / lows"), `${f.structure.highs} / ${f.structure.lows}`);
  });
  it("every module of every anchor names its sources with a registry status", () => {
    for (const { a } of all) {
      const secs = [...Object.values(a.technical), ...Object.values(a.regime), ...Object.values(a.volume), ...Object.values(a.microstructure), ...Object.values(a.intermarket), a.fundamental, a.sentiment, a.quantitative];
      for (const s of secs) assert.ok(s.status === "missing" ? s.missing.length > 0 : s.sources.length > 0, `${a.asOfUtc} ${s.status}`);
      for (const s of secs) for (const r of s.sources) assert.ok(["admitted", "withheld-terms", "excluded", "pending"].includes(r.registryStatus), r.id);
    }
  });
});

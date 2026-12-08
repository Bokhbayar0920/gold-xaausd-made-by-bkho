// Deep Research Engine P4: the unified snapshot and the report. The criteria of docs/research/deep-research-engine-architecture.md
// section 14 (C1-C10) each have a named test below. Data-dependent tests skip when the git-ignored history is absent; the skip is visible.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { normText, sha256 } from "../research/src/meta.mts";
import { ALFRED_IDS, CFTC_ID, FILE_TFS, PAIR_TFS, assembleAt, type DeepInputs, type Section, type Snapshot } from "../research/deep/assemble.mts";
import { detectConflicts, type ConflictInput } from "../research/deep/conflicts.mts";
import { indexAsOf, prepare, type Prepared } from "../research/deep/context.mts";
import type { Datum } from "../research/deep/evidence.mts";
import type { DeepSeries } from "../research/deep/gate.mts";
import { loadInputs } from "../research/deep/inputs.mts";
import { xauUrl } from "../research/deep/loader.mts";
import { KNOWLEDGE_CONFLICTS, PRIOR_FAMILIES, PRIOR_STATUS } from "../research/deep/prior-evidence.mts";
import { ANCHORS_UTC, KNOWN_ABSENT, buildAnchors, buildCensus, buildReport } from "../research/deep/report.mts";
import { renderSnapshot } from "../research/deep/render.mts";

const at = (iso: string) => Date.parse(iso) / 1000;
const REPORT = new URL("../research/reports/deep-p4-historical-snapshots.json", import.meta.url);
const haveData = existsSync(xauUrl("H1")) && existsSync(REPORT);
const skip = haveData ? false : "research/data is not on this machine (git-ignored)";

// ---------- synthetic inputs ----------
function synth(tf: DeepSeries["tf"], periodSec: number, n: number, seed: number, symbol: string): DeepSeries {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
  const candles: DeepSeries["candles"] = [];
  let price = symbol === "XAGUSD" ? 20 : 1500;
  let t = at("2019-03-04T00:00:00Z");
  for (let i = 0; i < n; i++) {
    const open = price;
    const close = open + rnd() * (symbol === "XAGUSD" ? 0.2 : 6);
    candles.push({ time: t, open, close, high: Math.max(open, close) + Math.abs(rnd()), low: Math.min(open, close) - Math.abs(rnd()) });
    price = close;
    t += periodSec;
    if (new Date(t * 1000).getUTCDay() === 6) t += 48 * 3600;
  }
  return { tf, symbol, point: 0.01, candles, offsetHours: candles.map(() => 2), spreadUsd: candles.map((_, i) => (i % 7 === 0 ? 0 : 0.2 + Math.abs(rnd()) * 0.2)), tickVolume: candles.map((_, i) => (i % 11 === 0 ? 0 : 50 + Math.floor(Math.abs(rnd()) * 400))) };
}
const cutSeries = (s: DeepSeries, asOf: number): DeepSeries => {
  const i = indexAsOf(s, asOf);
  return { ...s, candles: s.candles.slice(0, i + 1), offsetHours: s.offsetHours.slice(0, i + 1), spreadUsd: s.spreadUsd.slice(0, i + 1), tickVolume: s.tickVolume.slice(0, i + 1) };
};
const cftcRow = (reportDate: string, name: string, value: number, availableAt: string): Datum => ({ id: `${name}@${reportDate}`, name, value, observedAt: at(`${reportDate}T00:00:00Z`), availability: { basis: "verified-release", at: at(availableAt) }, source: "synthetic", limitations: [] });
const cftcReport = (reportDate: string, availableAt: string, oi: number): Datum[] => [
  cftcRow(reportDate, "CMX-gold-open-interest", oi, availableAt),
  cftcRow(reportDate, "CMX-gold-managed-money-long", oi * 0.4, availableAt),
  cftcRow(reportDate, "CMX-gold-managed-money-short", oi * 0.1, availableAt),
  cftcRow(reportDate, "CMX-gold-managed-money-spreading", oi * 0.05, availableAt),
];

const CUT = at("2024-05-12T00:00:00Z");
const REGISTRY: Record<string, string> = {
  ...Object.fromEntries(FILE_TFS.map((f) => [`xauusd-${f.toLowerCase()}`, "admitted"])),
  ...Object.fromEntries(PAIR_TFS.map((f) => [`xagusd-${f.toLowerCase()}`, "admitted"])),
  [CFTC_ID]: "admitted",
  ...Object.fromEntries(ALFRED_IDS.map((id) => [id, "withheld-terms"])),
};
const SERIES = { H1: synth("1H", 3600, 1500, 11, "XAUUSD"), H4: synth("4H", 14400, 500, 12, "XAUUSD"), D1: synth("1D", 86400, 260, 13, "XAUUSD") };
const SERIES_AG = { H1: synth("1H", 3600, 1500, 21, "XAGUSD"), H4: synth("4H", 14400, 500, 22, "XAGUSD"), D1: synth("1D", 86400, 260, 23, "XAGUSD") };
const CFTC = [...cftcReport("2019-05-07", "2019-05-10T12:00:00Z", 500000), ...cftcReport("2019-05-14", "2019-05-17T12:00:00Z", 510000)];
const ALFRED_DATA: Datum[] = [{ id: "DFII10@x", name: "DFII10", value: 0.5, observedAt: at("2019-05-01T00:00:00Z"), availability: { basis: "vintage-date-conservative", at: at("2019-05-02T12:00:00Z") }, source: "synthetic", limitations: [] }];

const prep = (rec: Record<string, DeepSeries>): Partial<Record<(typeof FILE_TFS)[number], Prepared>> => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, prepare(v)]));
const synthInputs = (over: Partial<DeepInputs> = {}): DeepInputs => ({ cutEpoch: CUT, cutUtc: "2024-05-12T00:00:00.000Z", xau: prep(SERIES), xag: prep(SERIES_AG), cftc: CFTC, alfred: ALFRED_DATA, termsCleared: false, registry: REGISTRY, ...over });
const truncated = (asOf: number): DeepInputs =>
  synthInputs({
    xau: prep(Object.fromEntries(Object.entries(SERIES).map(([k, v]) => [k, cutSeries(v, asOf)]))),
    xag: prep(Object.fromEntries(Object.entries(SERIES_AG).map(([k, v]) => [k, cutSeries(v, asOf)]))),
    cftc: CFTC.filter((d) => (d.availability.at as number) <= asOf),
  });
const MID = [at("2019-04-10T09:00:00Z"), at("2019-05-15T13:00:00Z"), at("2019-05-21T12:30:00Z"), at("2019-06-12T00:00:00Z")];

const sections = (s: Snapshot): Array<[string, Section<unknown>]> => [
  ...(["technical", "regime", "volume", "microstructure", "intermarket"] as const).flatMap((m) => Object.entries(s[m]).map(([k, v]) => [`${m}/${k}`, v as Section<unknown>] as [string, Section<unknown>])),
  ["fundamental", s.fundamental],
  ["sentiment", s.sentiment],
  ["quantitative", s.quantitative],
];

describe("C1 as-of invariance: the whole snapshot, Quantitative included, never depends on later data", () => {
  for (const asOf of MID) {
    it(`synthetic inputs truncated at ${new Date(asOf * 1000).toISOString()}`, () => {
      assert.deepEqual(assembleAt(truncated(asOf), asOf), assembleAt(synthInputs(), asOf));
    });
  }
  it("real anchors (skipped without data)", { skip }, () => {
    const real = loadInputs().inputs;
    for (const t of ["2012-03-14T12:00:00Z", "2019-12-31T19:00:00Z", "2020-10-28T12:00:00Z"]) {
      const asOf = at(t);
      const cutIn: DeepInputs = {
        ...real,
        xau: Object.fromEntries(Object.entries(real.xau).map(([k, p]) => [k, indexAsOf(p!.s, asOf) < 0 ? p! : prepare(cutSeries(p!.s, asOf))])),
        xag: Object.fromEntries(Object.entries(real.xag).map(([k, p]) => [k, indexAsOf(p!.s, asOf) < 0 ? p! : prepare(cutSeries(p!.s, asOf))])),
        cftc: real.cftc.filter((d) => (d.availability.at as number) <= asOf),
      };
      assert.deepEqual(assembleAt(cutIn, asOf), assembleAt(real, asOf), t);
    }
  });
});

describe("C2 every section carries a status and registry source ids", () => {
  it("each section has a status, at least one source, and every source id is in the registry", () => {
    for (const asOf of MID) {
      for (const [scope, s] of sections(assembleAt(synthInputs(), asOf))) {
        assert.ok(["ok", "partial", "missing", "withheld-terms"].includes(s.status), scope);
        assert.ok(s.sources.length > 0, scope);
        for (const r of s.sources) assert.notEqual(r.registryStatus, "absent", `${scope}: ${r.id}`);
        if (s.facts === null) assert.ok(s.missing.length > 0, `${scope}: a missing section must say why`);
      }
    }
  });
  it("a source that is not admitted is not read around: its section is missing and says why", () => {
    const snap = assembleAt(synthInputs({ registry: { ...REGISTRY, "xagusd-d1": "excluded", "cftc-cmx-gold-verified-2019-12": "excluded" } }), MID[1]);
    assert.equal(snap.intermarket.D1.status, "missing");
    assert.match(snap.intermarket.D1.missing[0], /not admitted \(registry status: excluded\)/);
    assert.equal(snap.sentiment.status, "missing");
    assert.notEqual(snap.intermarket.H1.status, "missing");
    assert.notEqual(snap.technical.D1.status, "missing");
  });
  it("on real data: used sources are admitted, ALFRED sources are withheld (skipped without data)", { skip }, () => {
    const real = loadInputs().inputs;
    const snap = assembleAt(real, at("2019-12-31T19:00:00Z"));
    for (const [scope, s] of sections(snap)) {
      if (scope === "fundamental") continue;
      for (const r of s.sources) assert.equal(r.registryStatus, "admitted", `${scope}: ${r.id}`);
    }
    for (const r of snap.fundamental.sources) assert.equal(r.registryStatus, "withheld-terms");
    assert.equal(snap.fundamental.status, "withheld-terms");
  });
});

describe("C3 determinism and recorded input hashes", () => {
  it("two assemblies of the same inputs are deep-equal", () => {
    assert.deepEqual(assembleAt(synthInputs(), MID[1]), assembleAt(synthInputs(), MID[1]));
  });
  it("two report builds are deep-equal and the recorded input hashes equal the files (skipped without data)", { skip }, () => {
    const a = loadInputs();
    const r1 = buildReport(a, { census: false });
    const r2 = buildReport(loadInputs(), { census: false });
    assert.deepEqual(r1, r2);
    const committed = JSON.parse(readFileSync(REPORT, "utf8"));
    assert.deepEqual(committed.inputs.sha256, JSON.parse(JSON.stringify(a.hashes)));
    assert.ok(committed.inputs.sha256.rawHistory && Object.keys(committed.inputs.sha256.rawHistory).length >= 8);
  });
});

describe("C4 no date or timestamp anywhere in a snapshot is after the as-of time, which is at or before the cut", () => {
  // Every string of the snapshot is scanned: facts, missing reasons, caveats, the rendering. Exempt: the declared cut (field and in the
  // rendering) and registry source ids (identifiers such as cftc-cmx-gold-verified-2019-12, not statements about the as-of time).
  const datesIn = (v: unknown, out: string[] = [], key = ""): string[] => {
    if (typeof v === "string") for (const m of v.matchAll(/[0-9]{4}-[0-9]{2}(-[0-9]{2})?(T[0-9:.]+Z)?/g)) out.push(m[0]);
    else if (Array.isArray(v)) v.forEach((x) => datesIn(x, out, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "cutUtc" && k !== "sources") datesIn(x, out, k);
    return out;
  };
  const epochOf = (d: string) => Date.parse(d.length === 7 ? `${d}-01T00:00:00Z` : d.length === 10 ? `${d}T00:00:00Z` : d) / 1000;
  const late = (snap: Snapshot, rendered: string[], asOf: number) =>
    datesIn({ snap, rendered: rendered.map((l) => l.split(snap.cutUtc).join("<cut>")) }).filter((d) => epochOf(d) > asOf);
  it("synthetic: nothing in the snapshot or its rendering names a later date", () => {
    for (const asOf of [...MID, at("2019-03-04T01:00:00Z")]) {
      const snap = assembleAt(synthInputs(), asOf);
      assert.deepEqual(late(snap, renderSnapshot(snap), asOf), [], new Date(asOf * 1000).toISOString());
      assert.ok(snap.integrity.asOfAtOrBeforeCut && snap.integrity.everyBarClosedByAsOf && snap.integrity.sentimentAvailableByAsOf);
    }
  });
  it("the engine refuses an as-of after the cut and accepts the cut itself", () => {
    assert.throws(() => assembleAt(synthInputs(), CUT + 1), /after the cut/);
    assert.doesNotThrow(() => assembleAt(synthInputs(), CUT));
    assert.throws(() => assembleAt(synthInputs(), Number.NaN), /finite/);
  });
  it("real anchors: nothing in a committed snapshot or its rendering names a later date (skipped without data)", { skip }, () => {
    const committed = JSON.parse(readFileSync(REPORT, "utf8")) as { anchors: Array<{ asOfUtc: string; snapshot: Snapshot; rendered: string[] }> };
    assert.equal(committed.anchors.length, ANCHORS_UTC.length);
    for (const a of committed.anchors) assert.deepEqual(late(a.snapshot, a.rendered, Date.parse(a.asOfUtc) / 1000), [], a.asOfUtc);
  });
});

describe("C5 no outcome words, no lean words, no look-ahead indexing", () => {
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1").replace(/"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""');
  const files = ["assemble", "conflicts", "quantitative", "render", "report", "inputs"];
  it("assembler, conflict, quantitative, render, report and input code never mention a forward return, outcome, profit or backtest", () => {
    for (const f of files) {
      const code = strip(readFileSync(new URL(`../research/deep/${f}.mts`, import.meta.url), "utf8"));
      assert.doesNotMatch(code, /\b(forward|outcome|profit|backtest|winRate|futureReturn)\w*/i, `${f}.mts`);
      assert.doesNotMatch(code, /\[\s*(i|idx|index)\s*\+\s*[0-9]/, `${f}.mts indexes ahead of the as-of bar`);
    }
  });
  it("no snapshot rendering or report carries a lean, a score or a performance statistic", { skip }, () => {
    const text = readFileSync(REPORT, "utf8");
    assert.doesNotMatch(text, /winRate|expectancy|profitFactor|profit factor|netProfit|sharpe|maxDrawdown|mean R|win rate/i);
    const rendered = (JSON.parse(text) as { anchors: Array<{ rendered: string[] }> }).anchors.flatMap((a) => a.rendered).join("\n");
    assert.doesNotMatch(rendered, /\b(bullish|bearish|buy|sell|long bias|short bias)\b/i);
    assert.doesNotMatch(JSON.stringify(Object.keys(JSON.parse(text).anchors[0].snapshot)), /lean|score|signal/i);
  });
  it("the P4 report is also covered by the older outcome-statistic guard's vocabulary (descriptive purpose is stated)", { skip }, () => {
    const j = JSON.parse(readFileSync(REPORT, "utf8"));
    assert.match(j._meta.notice, /not verified real-world trading performance/i);
    assert.match(j.purpose, /No hypothesis, backtest, forward return or outcome statistic/);
    assert.ok(j.anchors.every((a: { snapshot: Snapshot }) => a.snapshot.descriptiveOnly === true));
  });
});

describe("C6 the reserve is untouched", () => {
  it("only the development gate loads bars: the input loader uses loadDevelopment and never the ungated reader", () => {
    const src = readFileSync(new URL("../research/deep/inputs.mts", import.meta.url), "utf8");
    assert.match(src, /loadDevelopment\(/);
    assert.doesNotMatch(src, /rawToSeriesUngated|ticks_sample|M1\.json|M5\.json|real_volume/);
  });
  it("the assembler, conflict, quantitative and render modules read no file at all", () => {
    for (const f of ["assemble", "conflicts", "quantitative", "render"]) {
      const src = readFileSync(new URL(`../research/deep/${f}.mts`, import.meta.url), "utf8");
      assert.doesNotMatch(src, /node:fs|readFileSync|existsSync/, f);
    }
  });
  it("on real data every series ends at or before the cut and the dropped rows are only counted (skipped without data)", { skip }, () => {
    const l = loadInputs();
    for (const p of [...Object.values(l.inputs.xau), ...Object.values(l.inputs.xag)]) {
      const last = p!.s.candles[p!.s.candles.length - 1];
      assert.ok(last.time + p!.periodSec <= l.inputs.cutEpoch, `${p!.s.symbol} ${p!.s.tf}`);
    }
    assert.ok(Object.values(l.droppedAfterCut).every((n) => Number.isInteger(n) && n >= 0));
  });
});

describe("C7 missing, unknown and withheld are explicit", () => {
  it("series that are not loaded or have not started are missing with a reason", () => {
    const snap = assembleAt(synthInputs(), MID[1]);
    for (const f of ["M15", "M30", "W1"] as const) {
      assert.equal(snap.technical[f].status, "missing");
      assert.match(snap.technical[f].missing[0], /admitted but not loaded/);
    }
    const early = assembleAt(synthInputs(), at("2019-03-04T01:00:00Z"));
    assert.equal(early.technical.D1.status, "missing");
    assert.match(early.technical.D1.missing[0], /no closed 1D bar at the as-of time/);
  });
  it("Fundamental stays withheld even when synthetic ALFRED data is supplied and terms are not cleared", () => {
    const snap = assembleAt(synthInputs({ alfred: ALFRED_DATA, termsCleared: false }), MID[1]);
    assert.equal(snap.fundamental.status, "withheld-terms");
    assert.ok(!JSON.stringify(snap.fundamental.facts).includes('"value":0.5'));
    const cleared = assembleAt(synthInputs({ termsCleared: true }), MID[1]);
    assert.equal(cleared.fundamental.status, "withheld-terms", "the registry still says withheld, so a flag alone does not release it");
  });
  it("a spread of 0 is not recorded, never a value", () => {
    const p = prepare(SERIES.H1);
    const i = SERIES.H1.spreadUsd.findIndex((x, k) => x === 0 && k > 600);
    const snap = assembleAt(synthInputs(), p.s.candles[i].time + 3600);
    assert.equal(snap.microstructure.H1.facts?.spreadRecorded, false);
    assert.equal(snap.microstructure.H1.facts?.spread, null);
  });
  it("sentiment is missing before the first verified report and stale long after it", () => {
    assert.equal(assembleAt(synthInputs(), at("2019-05-08T00:00:00Z")).sentiment.status, "missing");
    const later = assembleAt(synthInputs(), at("2019-06-12T00:00:00Z")).sentiment.facts?.latestReport;
    assert.equal(later?.stale, true);
    assert.equal(later?.reportDate, "2019-05-14");
  });
  it("the consolidated missing list names its scopes, and the report states what the data never contains", () => {
    const snap = assembleAt(synthInputs(), MID[1]);
    assert.ok(snap.missing.length > 0 && snap.missing.every((m) => m.scopes.length > 0));
    assert.ok(KNOWN_ABSENT.some((k) => /FRED/.test(k)) && KNOWN_ABSENT.some((k) => /exposed/.test(k)));
  });
  it("on real data: M15 is missing before 2022-08 and sentiment before the first verified report (skipped without data)", { skip }, () => {
    const real = loadInputs().inputs;
    const a = assembleAt(real, at("2019-12-05T00:00:00Z"));
    assert.equal(a.technical.M15.status, "missing");
    assert.match(a.technical.M15.missing[0], /no closed 15m bar at the as-of time/);
    assert.ok(!/2022/.test(a.technical.M15.missing[0]), "the reason must not name the start date of later data");
    assert.equal(a.sentiment.status, "missing");
    assert.equal(assembleAt(real, at("2019-12-31T19:00:00Z")).sentiment.status, "partial");
  });
});

describe("C8 conflict rules fire on disagreement and stay silent otherwise", () => {
  const tech = (above: number, h: "HH" | "LH", l: "HL" | "LL") => ({ closeMinusEma50InAtr: above, structure: { highs: h, lows: l } }) as never;
  const reg = (band: string | null, dir: string | null, session: string[] | null = null, clock = false) => ({ trend: { band, diDirection: dir }, session: { names: session }, clock: { uncertainByUpTo1Hour: clock, reason: clock ? "x" : null } }) as never;
  const inter = (c20: number | null, c250: number | null) => ({ correlations: [{ window: 20, corr: c20 }, { window: 250, corr: c250 }] }) as never;
  const base = (over: Partial<ConflictInput> = {}): ConflictInput => ({
    tfs: ["H1", "D1"],
    technical: { H1: tech(1, "HH", "HL"), D1: tech(2, "HH", "HL") },
    regime: { H1: reg("strong", "+DI above -DI"), D1: reg("strong", "+DI above -DI") },
    intermarket: { H1: inter(0.8, 0.7) },
    ...over,
  });
  const ids = (i: ConflictInput) => detectConflicts(i).map((c) => c.id);
  it("agreement fires nothing", () => assert.deepEqual(ids(base()), []));
  it("R1 needs both extremes: strong with developing is not a conflict", () => {
    assert.ok(ids(base({ regime: { H1: reg("strong", "+DI above -DI"), D1: reg("range-or-weak", "+DI above -DI") } })).includes("R1-adx-band-extremes"));
    assert.ok(!ids(base({ regime: { H1: reg("strong", "+DI above -DI"), D1: reg("developing", "+DI above -DI") } })).includes("R1-adx-band-extremes"));
  });
  it("R2 DI directions, R3 price versus EMA50, R4 swing structure", () => {
    const r = ids(base({ regime: { H1: reg("strong", "+DI above -DI"), D1: reg("strong", "-DI above +DI") }, technical: { H1: tech(1, "HH", "HL"), D1: tech(-1, "LH", "LL") } }));
    for (const id of ["R2-di-direction", "R3-price-vs-ema50", "R4-swing-structure"]) assert.ok(r.includes(id as never), id);
    assert.ok(!ids(base({ technical: { H1: tech(1, "HH", "HL"), D1: tech(2, "LH", "HL") } })).includes("R4-swing-structure"));
  });
  it("R5 needs opposite signs; a missing window never fires", () => {
    assert.ok(ids(base({ intermarket: { H1: inter(-0.2, 0.7) } })).includes("R5-intermarket-window-sign"));
    assert.ok(!ids(base({ intermarket: { H1: inter(null, 0.7) } })).includes("R5-intermarket-window-sign"));
    assert.ok(!ids(base({ intermarket: { H1: inter(0.1, 0.7) } })).includes("R5-intermarket-window-sign"));
  });
  it("R6 needs a session label and an uncertain clock together", () => {
    assert.ok(ids(base({ regime: { H1: reg("strong", "+DI above -DI", ["london"], true), D1: reg("strong", "+DI above -DI", null, true) } })).includes("R6-session-on-uncertain-clock"));
    assert.ok(!ids(base({ regime: { H1: reg("strong", "+DI above -DI", ["london"], false), D1: reg("strong", "+DI above -DI", null, true) } })).includes("R6-session-on-uncertain-clock"));
  });
});

describe("Quantitative: sample facts and approximate intervals", () => {
  it("n_eff never exceeds the pair count and the interval brackets the correlation (synthetic)", () => {
    const q = assembleAt(synthInputs(), MID[1]).quantitative.facts!;
    assert.ok(q.correlationUncertainty.length > 0);
    for (const c of q.correlationUncertainty) {
      if (c.nEffApprox !== null) assert.ok(c.nEffApprox <= c.pairs + 1e-9 && c.nEffApprox > 0);
      if (c.interval95Approx && c.corr !== null) assert.ok(c.interval95Approx[0] <= c.corr && c.corr <= c.interval95Approx[1]);
    }
    assert.equal(q.sampleCoverage.H1.barsAvailable, indexAsOf(SERIES.H1, MID[1]) + 1);
  });
  it("the interval is the Fisher-z interval at n_eff (recomputed from the reported figures)", () => {
    const c = assembleAt(synthInputs(), MID[1]).quantitative.facts!.correlationUncertainty.find((x) => x.window === 250 && x.pairTf === "1H" && x.interval95Approx);
    if (!c) return;
    const z = Math.atanh(c.corr as number);
    const se = 1 / Math.sqrt((c.nEffApprox as number) - 3);
    assert.ok(Math.abs(Math.tanh(z - 1.96 * se) - c.interval95Approx![0]) < 0.01);
    assert.ok(Math.abs(Math.tanh(z + 1.96 * se) - c.interval95Approx![1]) < 0.01);
  });
});

describe("C9 prior evidence is verbatim and pinned", () => {
  const norm = (s: string) => s.replace(/\s+/g, " ");
  const quotes = [...PRIOR_FAMILIES.flatMap((f) => f.quotes), ...PRIOR_STATUS.map((s) => s.quote), ...KNOWLEDGE_CONFLICTS.flatMap((k) => k.positions)];
  it("every quoted sentence occurs in its cited repository file", () => {
    assert.ok(quotes.length >= 25);
    for (const q of quotes) {
      const text = norm(readFileSync(new URL(`../${q.file}`, import.meta.url), "utf8"));
      assert.ok(text.includes(norm(q.text)), `${q.file}: ${q.text}`);
    }
  });
  it("quotes carry no performance figure (the report must stay free of outcome statistics)", () => {
    for (const q of quotes) assert.doesNotMatch(q.text, /winRate|expectancy|profit factor|sharpe|drawdown|mean R/i, q.text);
  });
  it("every cited result file exists and the committed report pins its SHA-256 (skipped without the report)", { skip: existsSync(REPORT) ? false : "report absent" }, () => {
    const j = JSON.parse(readFileSync(REPORT, "utf8")) as { priorEvidence: { families: Array<{ id: string; resultFiles: string[]; resultFileSha256: Record<string, string | null> }> } };
    assert.equal(j.priorEvidence.families.length, PRIOR_FAMILIES.length);
    for (const f of j.priorEvidence.families) {
      for (const p of f.resultFiles) {
        const url = new URL(`../${p}`, import.meta.url);
        assert.ok(existsSync(url), p);
        assert.equal(f.resultFileSha256[p], sha256(normText(readFileSync(url, "utf8"))), p);
      }
    }
  });
  it("the knowledge-conflict register has unique ids, a treatment of listed-not-netted, and the L3B lead is shown in words", () => {
    assert.equal(new Set(KNOWLEDGE_CONFLICTS.map((k) => k.id)).size, KNOWLEDGE_CONFLICTS.length);
    assert.ok(KNOWLEDGE_CONFLICTS.every((k) => k.treatment === "listed, not netted" && k.positions.length >= 1));
    const l3b = KNOWLEDGE_CONFLICTS.find((k) => k.id === "K9-l3b-lead")!;
    assert.ok(l3b.positions.length >= 3);
    const snap = assembleAt(synthInputs(), MID[1]);
    assert.ok(snap.knowledgeConflictIds.includes("K8-vault-draft") && snap.knowledgeConflictIds.includes("K9-l3b-lead"));
  });
});

describe("rendering", () => {
  it("renders statuses, missing and conflicts without a lean, score or advice", () => {
    const text = renderSnapshot(assembleAt(synthInputs(), MID[1])).join("\n");
    assert.match(text, /no signal, score or direction/);
    assert.match(text, /fundamental: withheld-terms/);
    assert.match(text, /M15: missing/);
    assert.doesNotMatch(text, /\b(bullish|bearish|buy|sell)\b/i);
  });
});

describe("C10 report drift (skipped without data)", () => {
  it("the committed anchors equal a fresh assembly, and the self-checks hold", { skip }, () => {
    const committed = JSON.parse(readFileSync(REPORT, "utf8"));
    const fresh = buildAnchors(loadInputs().inputs);
    assert.equal(committed.anchors.length, ANCHORS_UTC.length);
    assert.deepEqual(JSON.parse(JSON.stringify(fresh)), committed.anchors);
    assert.equal(committed.selfChecks.everyAnchorIntegrityTrue, true);
    assert.equal(committed.selfChecks.censusIntegrityFailures, 0);
    assert.ok(committed.lookRegister.some((l: { id: string }) => l.id === "deep-p4-snapshots-v1"));
  });
  it("the committed census for 2019 equals a fresh census of 2019", { skip }, () => {
    const committed = JSON.parse(readFileSync(REPORT, "utf8"));
    const fresh = buildCensus(loadInputs().inputs, 2019);
    assert.deepEqual(JSON.parse(JSON.stringify(fresh.byYear["2019"])), committed.census.byYear["2019"]);
    assert.equal(committed.census.lastDayUtc, "2024-05-10");
    assert.ok(Date.parse(`${committed.census.lastDayUtc}T12:00:00Z`) / 1000 < CUT);
  });
  it("the anchors were chosen by data features: the list is the one frozen in section 14", () => {
    const doc = readFileSync(new URL("../docs/research/deep-research-engine-architecture.md", import.meta.url), "utf8");
    assert.match(doc, /Anchors \(full snapshots\), chosen by data features only/);
    assert.equal(ANCHORS_UTC.length, 19);
    for (const t of ["2024-05-10T21:00:00Z", "2012-03-14T12:00:00Z", "2019-03-20T12:00:00Z", "2020-10-28T12:00:00Z", "2019-12-14T12:00:00Z"]) assert.ok(ANCHORS_UTC.includes(t), t);
  });
});

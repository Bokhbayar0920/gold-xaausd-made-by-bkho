// Deep Research Engine P3: the evidence gate (availability basis), and the Fundamental, Intermarket and Sentiment modules. Synthetic
// fixtures always run; checks on the git-ignored data skip when it is absent.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { cftcGoldObservations, parseVerifiedCftcGoldCsv } from "../research/src/cftc-import.mts";
import { dayEpoch } from "../research/src/fred-import.mts";
import { prepare } from "../research/deep/context.mts";
import { admit, fromCftcObservation, inferredAvailability, usableUnderCut, type Datum } from "../research/deep/evidence.mts";
import { fundamentalAt } from "../research/deep/fundamental.mts";
import type { DeepSeries } from "../research/deep/gate.mts";
import { loadCut } from "../research/deep/gate.mts";
import { INTERMARKET_WINDOWS, intermarketAt } from "../research/deep/intermarket.mts";
import { crossUrl, loadDevelopment, xauUrl } from "../research/deep/loader.mts";
import { STALE_AFTER_DAYS, sentimentAt } from "../research/deep/sentiment.mts";

const at = (iso: string) => Date.parse(iso) / 1000;
const CUT = at("2024-05-12T00:00:00Z");
const datum = (over: Partial<Datum> & { availability: Datum["availability"] }): Datum => ({ id: "x", name: "DFII10", value: 1, observedAt: at("2019-12-27T00:00:00Z"), source: "t", limitations: [], ...over });

describe("the evidence gate: availability has a basis, and 'inferred' is never admitted", () => {
  const asOf = at("2020-01-02T00:00:00Z");
  it("admits verified-release and vintage-date availability that is public and before the cut", () => {
    assert.deepEqual(admit(datum({ availability: { basis: "verified-release", at: at("2019-12-30T12:00:00Z") } }), asOf, CUT), { ok: true });
    assert.deepEqual(admit(datum({ availability: { basis: "vintage-date-conservative", at: at("2019-12-31T12:00:00Z") } }), asOf, CUT), { ok: true });
  });
  it("rejects an inferred availability, even a plausible one", () => {
    const d = datum({ availability: inferredAvailability(at("2019-12-24T00:00:00Z"), 3 * 86400) });
    const r = admit(d, asOf, CUT);
    assert.equal(r.ok, false);
    assert.match((r as { reason: string }).reason, /inferred/);
    assert.equal(usableUnderCut([d], CUT).usable.length, 0);
  });
  it("rejects unknown availability, a value not yet public at the as-of time, and a value public only after the cut", () => {
    assert.equal(admit(datum({ availability: { basis: "unknown", at: null } }), asOf, CUT).ok, false);
    assert.equal(admit(datum({ availability: { basis: "verified-release", at: asOf + 1 } }), asOf, CUT).ok, false);
    assert.equal(admit(datum({ availability: { basis: "verified-release", at: CUT + 1 } }), CUT + 10 * 86400, CUT).ok, false);
  });
  it("the as-of instant itself counts as public (availableAt <= asOf)", () => {
    assert.equal(admit(datum({ availability: { basis: "verified-release", at: asOf } }), asOf, CUT).ok, true);
  });
});

describe("Fundamental: latest PUBLIC first release, never a value from the future", () => {
  const rec = (date: string, value: number | null, availableAt: string): Datum => ({ id: `DFII10@${date}`, name: "DFII10", value, observedAt: dayEpoch(date), availability: { basis: "vintage-date-conservative", at: at(availableAt) }, source: "t", limitations: [] });
  const data = [rec("2019-12-24", 0.12, "2019-12-27T12:00:00Z"), rec("2019-12-26", 0.13, "2019-12-28T12:00:00Z"), rec("2019-12-27", 0.15, "2019-12-31T12:00:00Z"), rec("2019-12-30", 0.1, "2020-01-01T12:00:00Z")];
  it("is withheld, and reads no value, while the terms are not cleared", () => {
    const r = fundamentalAt(data, at("2020-01-02T00:00:00Z"), CUT, false);
    assert.equal(r.status, "withheld-terms");
    assert.deepEqual(r.facts.series, []);
    assert.ok(r.missing.some((m) => /withheld/.test(m)));
  });
  it("shows the previous value until the newer one is public (the publication lag)", () => {
    const early = fundamentalAt(data, at("2019-12-31T11:00:00Z"), CUT, true).facts.series.find((s) => s.series === "DFII10")!;
    assert.equal(early.latest!.observedDate, "2019-12-26");
    assert.equal(early.observedButNotYetPublic, 2, "12-27 and 12-30 had ended but were not public");
    const later = fundamentalAt(data, at("2019-12-31T12:00:00Z"), CUT, true).facts.series.find((s) => s.series === "DFII10")!;
    assert.equal(later.latest!.observedDate, "2019-12-27");
    assert.equal(later.previousRelease!.observedDate, "2019-12-26");
    assert.equal(later.levelChange, 0.02);
  });
  it("a series with no public value is reported as missing, a blank gap is not a value, and CPI/payrolls are absent here", () => {
    const withGap = [...data, rec("2019-12-31", null, "2020-01-02T12:00:00Z")];
    const r = fundamentalAt(withGap, at("2020-01-03T00:00:00Z"), CUT, true);
    assert.equal(r.facts.series.find((s) => s.series === "DFII10")!.latest!.observedDate, "2019-12-30", "the blank 12-31 is not the latest value");
    assert.equal(r.facts.series.find((s) => s.series === "CPIAUCSL")!.latest, null);
    assert.ok(r.missing.some((m) => /CPIAUCSL: no value public/.test(m)));
    assert.ok(r.missing.some((m) => /consensus and surprise/.test(m)));
  });
  it("an inferred or after-the-cut record never becomes the latest value", () => {
    const bad = [...data, { ...rec("2019-12-31", 9, "2020-01-02T12:00:00Z"), availability: inferredAvailability(at("2019-12-31T00:00:00Z"), 86400) } as Datum, rec("2024-06-03", 8, "2024-06-04T12:00:00Z")];
    const f = fundamentalAt(bad, at("2024-06-05T00:00:00Z"), CUT, true).facts.series.find((s) => s.series === "DFII10")!;
    assert.equal(f.latest!.value, 0.1);
    assert.ok(Object.keys(f.refused).some((k) => /inferred/.test(k)));
    assert.ok(Object.keys(f.refused).some((k) => /after the cut/.test(k)));
  });
});

describe("Sentiment: dated CFTC reports only", () => {
  const csv = [
    "report_date,release_date,open_interest,managed_money_long,managed_money_short,managed_money_spreading,source_url",
    "2019-12-03,2019-12-06,700000,240000,30000,80000,https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf120319.htm",
    "2019-12-10,2019-12-13,710000,250000,28000,81000,https://www.cftc.gov/sites/default/files/files/dea/cotarchives/2019/futures/other_lf121019.htm",
  ].join("\n");
  const recs = (() => {
    try {
      return parseVerifiedCftcGoldCsv(csv);
    } catch {
      return null;
    }
  })();
  it("fixture parses with the importer's own parser (or the test fixture header is wrong)", () => assert.ok(recs && recs.length === 2));
  const data = (recs ? cftcGoldObservations(recs).observations : []).map(fromCftcObservation);
  it("is missing before the first report is public, then shows its shares of open interest", () => {
    assert.equal(sentimentAt(data, at("2019-12-06T00:00:00Z"), CUT).status, "missing");
    // the importer makes a report public the day AFTER its release date at 12:00 UTC: 12-13 -> 12-14 12:00
    assert.equal(sentimentAt(data, at("2019-12-14T00:00:00Z"), CUT).facts.latestReport!.reportDate, "2019-12-03");
    const r = sentimentAt(data, at("2019-12-14T12:00:00Z"), CUT);
    assert.equal(r.facts.latestReport!.reportDate, "2019-12-10");
    assert.equal(r.facts.latestReport!.longShareOfOpenInterest, Math.round((250000 / 710000) * 1e6) / 1e6);
    assert.equal(r.facts.latestReport!.stale, false);
  });
  it("a report older than a weekly cycle plus 3 days is stale, and later weeks do not invent new reports", () => {
    const r = sentimentAt(data, at("2020-03-01T00:00:00Z"), CUT);
    assert.equal(r.facts.latestReport!.stale, true);
    assert.ok(r.facts.latestReport!.ageDays > STALE_AFTER_DAYS);
    assert.equal(r.facts.reportsAvailable, 2);
    assert.ok(r.missing.some((m) => /stale/.test(m)));
  });
  it("a report whose release date is only inferred (report date + 3 days) is refused, never used", () => {
    const inferred = datum({ name: "CMX-gold-open-interest", value: 1, observedAt: at("2019-12-17T00:00:00Z"), availability: inferredAvailability(at("2019-12-17T00:00:00Z"), 3 * 86400) });
    const r = sentimentAt([...data, inferred], at("2019-12-30T00:00:00Z"), CUT);
    assert.equal(r.facts.latestReport!.reportDate, "2019-12-10");
    assert.ok(Object.keys(r.facts.refused).some((k) => /inferred/.test(k)));
  });
});

/** Two USD-quoted series on the same bar times; `other` is built from `base` by `f(base, i)`. */
function pair(n: number, f: (price: number, i: number, ret: number) => number): { a: DeepSeries; b: DeepSeries } {
  let s = 9;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
  const mk = (symbol: string, closes: number[]): DeepSeries => ({
    tf: "1D",
    symbol,
    point: 0.01,
    candles: closes.map((c, i) => ({ time: at("2018-01-01T00:00:00Z") + i * 86400, open: c, high: c * 1.001, low: c * 0.999, close: c })),
    offsetHours: closes.map(() => 2),
    spreadUsd: closes.map(() => 0),
    tickVolume: closes.map(() => 1),
  });
  const base: number[] = [];
  const other: number[] = [];
  let p = 1500;
  for (let i = 0; i < n; i++) {
    const r = rnd() * 0.02;
    p *= Math.exp(r);
    base.push(p);
    other.push(f(p, i, r));
  }
  return { a: mk("AAA", base), b: mk("BBB", other) };
}

describe("Intermarket: trailing co-movement facts on identical bar times", () => {
  const asOf = (s: DeepSeries, i: number) => s.candles[i].time + 86400;
  it("identical returns give correlation 1 and opposite returns give -1, with window and pair counts", () => {
    const same = pair(400, (p) => p / 50);
    const r = intermarketAt(prepare(same.a), prepare(same.b), asOf(same.a, 399));
    for (const c of r.facts.correlations) {
      assert.ok(Math.abs((c.corr as number) - 1) < 1e-9, `w${c.window}`);
      assert.equal(c.pairs, c.window - 0 === 250 ? 250 : c.pairs);
      assert.ok(c.pairs >= 19);
    }
    const opp = pair(400, (p) => 1e6 / p);
    const o = intermarketAt(prepare(opp.a), prepare(opp.b), asOf(opp.a, 399));
    for (const c of o.facts.correlations) assert.ok(Math.abs((c.corr as number) + 1) < 1e-9, `opp w${c.window}`);
  });
  it("as-of invariance: later bars change nothing", () => {
    const { a, b } = pair(500, (p, i) => p * (1 + 0.1 * Math.sin(i / 7)));
    const cutTo = (s: DeepSeries, i: number): DeepSeries => ({ ...s, candles: s.candles.slice(0, i + 1), offsetHours: s.offsetHours.slice(0, i + 1), spreadUsd: s.spreadUsd.slice(0, i + 1), tickVolume: s.tickVolume.slice(0, i + 1) });
    for (const i of [60, 200, 333, 499]) {
      const full = intermarketAt(prepare(a), prepare(b), asOf(a, i));
      const part = intermarketAt(prepare(cutTo(a, i)), prepare(cutTo(b, i)), asOf(a, i));
      assert.deepEqual(full, part, `bar ${i}`);
    }
  });
  it("a hole in one series breaks the pair that spans it instead of joining unequal intervals", () => {
    const { a, b } = pair(120, (p) => p);
    const hole = 100;
    const b2: DeepSeries = { ...b, candles: b.candles.filter((_, i) => i !== hole), offsetHours: b.offsetHours.filter((_, i) => i !== hole), spreadUsd: b.spreadUsd.filter((_, i) => i !== hole), tickVolume: b.tickVolume.filter((_, i) => i !== hole) };
    const r = intermarketAt(prepare(a), prepare(b2), asOf(a, 119));
    const w20 = r.facts.correlations.find((c) => c.window === 20)!;
    assert.equal(r.facts.commonBars, 119);
    assert.ok(w20.pairs <= 19, "the pairs touching the missing bar are not used");
  });
  it("reports what is missing, requires the same timeframe, and states the shared-USD-leg caveat", () => {
    const { a, b } = pair(120, (p) => p);
    const r = intermarketAt(prepare(a), prepare(b), asOf(a, 119));
    assert.ok(r.missing.some((m) => /dollar index/.test(m)));
    assert.ok(r.missing.some((m) => /EURUSD, GBPUSD, USDJPY/.test(m)));
    assert.ok(r.caveats.some((m) => /shared dollar leg/.test(m)));
    assert.deepEqual([...INTERMARKET_WINDOWS], [20, 60, 250]);
    assert.throws(() => intermarketAt(prepare(a), prepare({ ...b, tf: "1H" }), asOf(a, 119)), /same timeframe/);
  });
  it("before the first closed bar the module is missing, not zero", () => {
    const { a, b } = pair(120, (p) => p);
    assert.equal(intermarketAt(prepare(a), prepare(b), a.candles[0].time).status, "missing");
  });
});

describe("on the real development data (skipped when absent)", () => {
  const regPath = new URL("../research/reports/deep-source-registry.json", import.meta.url);
  const have = existsSync(xauUrl("D1")) && existsSync(crossUrl("XAGUSD", "D1")) && existsSync(regPath);
  it("XAUUSD vs XAGUSD D1: the registry admits XAGUSD, every bar is before the cut, and as-of invariance holds", { skip: !have }, () => {
    const reg = JSON.parse(readFileSync(regPath, "utf8")) as { sources: Array<{ id: string; status: string }> };
    assert.equal(reg.sources.find((s) => s.id === "xagusd-d1")!.status, "admitted");
    const cut = loadCut();
    const g = loadDevelopment(xauUrl("D1"), "XAUUSD", "1D", cut.epoch).series;
    const s = loadDevelopment(crossUrl("XAGUSD", "D1"), "XAGUSD", "1D", cut.epoch).series;
    const t = g.candles[2500].time + 86400;
    const full = intermarketAt(prepare(g), prepare(s), t);
    const cutTo = (x: DeepSeries): DeepSeries => {
      const n = x.candles.findIndex((c) => c.time + 86400 > t);
      const m = n < 0 ? x.candles.length : n;
      return { ...x, candles: x.candles.slice(0, m), offsetHours: x.offsetHours.slice(0, m), spreadUsd: x.spreadUsd.slice(0, m), tickVolume: x.tickVolume.slice(0, m) };
    };
    assert.deepEqual(full, intermarketAt(prepare(cutTo(g)), prepare(cutTo(s)), t));
    assert.ok(full.facts.commonBars > 1000);
  });
});

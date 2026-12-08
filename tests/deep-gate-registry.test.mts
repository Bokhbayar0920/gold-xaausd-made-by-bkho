// Deep Research Engine P1: cut gate, loader and source registry. Synthetic cases always run; checks against the (git-ignored)
// data folders skip when the data is not on the machine.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { loadSeries } from "../research/src/feed.mts";
import { computeSeal, developmentSeries } from "../research/src/seal.mts";
import { assertDevelopment, gateAvailable, gateSeries, loadCut, type DeepSeries } from "../research/deep/gate.mts";
import { CROSS_RAW, crossUrl, loadDevelopment, rawToSeriesUngated, xauUrl } from "../research/deep/loader.mts";
import { FRED_TERMS_CLEARED, buildRegistry } from "../research/deep/registry.mts";
import { hashRawData } from "../research/src/dataset.mts";

const HAVE_XAU = existsSync(xauUrl("H1"));
const HAVE_FX = existsSync(crossUrl("EURUSD", "H1"));
const cut = loadCut();
const at = (iso: string) => Date.parse(iso) / 1000;

describe("cut gate", () => {
  it("reads the sealed cut from oos-seal.json: Sunday 00:00 UTC, 2024-05-12", () => {
    assert.equal(cut.utc, "2024-05-12T00:00:00.000Z");
    assert.equal(cut.epoch, at("2024-05-12T00:00:00Z"));
    assert.equal(new Date(cut.epoch * 1000).getUTCDay(), 0);
  });

  it("gateSeries keeps only bars that closed before the cut and cuts every parallel array", () => {
    const raw = { meta: { point: 0.01 }, rows: [] as number[][] };
    // six H1 bars on the server clock (May, +3h): UTC opens cut-4h .. cut+1h; the bar opening at cut-1h closes exactly AT the cut and is kept
    const start = cut.epoch - 4 * 3600 + 3 * 3600;
    for (let k = 0; k < 6; k++) raw.rows.push([start + k * 3600, 1, 2, 0.5, 1.5, 10 + k, 15, 999]);
    const full = rawToSeriesUngated(raw, "TEST", "1H");
    const dev = gateSeries(full, cut.epoch, 3600);
    assert.equal(dev.candles.length, 4);
    assert.equal(dev.spreadUsd.length, 4);
    assert.equal(dev.offsetHours.length, 4);
    assert.deepEqual(dev.tickVolume, [10, 11, 12, 13]);
    assert.ok(dev.candles.every((c) => c.time + 3600 <= cut.epoch));
    assertDevelopment(dev, cut.epoch, 3600);
    assert.throws(() => assertDevelopment(full, cut.epoch, 3600), /after the cut/);
  });

  it("the loader never exposes the extra column: real_volume (index 7) is ignored", () => {
    const rows = [[cut.epoch - 7200, 1, 2, 1, 1.5, 5, 10, 123456789]];
    const s = rawToSeriesUngated({ meta: { point: 0.01 }, rows }, "TEST", "1H");
    assert.deepEqual(Object.keys(s).sort(), ["candles", "offsetHours", "point", "spreadUsd", "symbol", "tf", "tickVolume"]);
    assert.equal(JSON.stringify(s).includes("123456789"), false);
  });

  it("converts the clock per bar, so a series across a DST switch is not one fixed offset", () => {
    const rows = [[at("2019-03-08T12:00:00Z") + 2 * 3600, 1, 2, 1, 1, 1, 0, 0], [at("2019-03-12T12:00:00Z") + 3 * 3600, 1, 2, 1, 1, 1, 0, 0]];
    const s = rawToSeriesUngated({ meta: { point: 0.01 }, rows }, "TEST", "1H");
    assert.deepEqual(s.offsetHours, [2, 3]);
    assert.equal(s.candles[0].time, at("2019-03-08T12:00:00Z"));
    assert.equal(s.candles[1].time, at("2019-03-12T12:00:00Z"));
  });

  it("keeps FX spreads in price units (no rounding to cents)", () => {
    const s = rawToSeriesUngated({ meta: { point: 0.00001 }, rows: [[1_300_000_000, 1, 1, 1, 1, 1, 9, 0]] }, "EURUSD", "1H");
    assert.equal(s.spreadUsd[0], 0.00009);
  });

  it("gateAvailable excludes records public after the cut and records whose availability is unknown", () => {
    const recs = [{ availableAt: cut.epoch - 1 }, { availableAt: cut.epoch }, { availableAt: cut.epoch + 1 }, { availableAt: null }];
    const g = gateAvailable(recs, cut.epoch);
    assert.equal(g.kept.length, 2);
    assert.equal(g.afterCut, 1);
    assert.equal(g.unknownAvailability, 1);
  });

  it("assertDevelopment rejects disordered times and unequal parallel arrays", () => {
    const base = rawToSeriesUngated({ meta: { point: 0.01 }, rows: [[cut.epoch - 20000, 1, 2, 1, 1, 1, 1, 0], [cut.epoch - 16000, 1, 2, 1, 1, 1, 1, 0]] }, "T", "1H");
    assertDevelopment(base, cut.epoch, 3600);
    const bad: DeepSeries = { ...base, candles: [base.candles[1], base.candles[0]] };
    assert.throws(() => assertDevelopment(bad, cut.epoch, 3600), /strictly increase/);
    assert.throws(() => assertDevelopment({ ...base, tickVolume: [1] }, cut.epoch, 3600), /differ in length/);
  });
});

describe("source registry (static part, no data needed)", () => {
  const { entries } = buildRegistry(cut, null);
  const byId = (id: string) => entries.find((e) => e.id === id);

  it("excludes, with a reason, every reserve-only or unverified source", () => {
    for (const id of ["xauusd-m1", "xauusd-m5", "xauusd-real-volume-column", "dfii10-current-vintage", "forward-data", "backtest-data-legacy", "cftc-disaggregated-2019-annual"]) {
      const e = byId(id);
      assert.ok(e, id);
      assert.equal(e!.status, "excluded", id);
      assert.ok(e!.reason.length > 20, id);
    }
    assert.ok(entries.filter((e) => e.id.startsWith("ticks-sample-") || e.path.includes("ticks_sample")).every((e) => e.status === "excluded"));
  });

  it("the extra symbols stay pending until the weekly-open test has a verdict", () => {
    const fx = entries.filter((e) => /^(eurusd|gbpusd|usdjpy|xagusd)-/.test(e.id));
    assert.equal(fx.length, 12);
    assert.ok(fx.every((e) => e.status === "pending-timezone-validation"));
    const after = buildRegistry(cut, { EURUSD: "PASS", GBPUSD: "FAIL", USDJPY: "INCONCLUSIVE", XAGUSD: "PASS" }).entries;
    assert.equal(after.find((e) => e.id === "eurusd-h1")!.status, "admitted");
    assert.equal(after.find((e) => e.id === "gbpusd-h1")!.status, "excluded");
    assert.equal(after.find((e) => e.id === "usdjpy-d1")!.status, "excluded");
  });

  it("a Friday-close PASS admits a symbol that failed the weekly open only when the XAUUSD validity gate held", () => {
    const open = { EURUSD: "FAIL", GBPUSD: "FAIL", USDJPY: "FAIL", XAGUSD: "PASS" } as const;
    const invalid = buildRegistry(cut, open, { valid: false, verdicts: { EURUSD: "INVALID-TEST", GBPUSD: "INVALID-TEST", USDJPY: "INVALID-TEST", XAGUSD: "INVALID-TEST" } }).entries;
    assert.equal(invalid.find((e) => e.id === "eurusd-h1")!.status, "excluded");
    assert.match(invalid.find((e) => e.id === "eurusd-h1")!.reason, /INVALID/);
    const serverAnchored = buildRegistry(cut, open, { valid: true, verdicts: { EURUSD: "INCONCLUSIVE-SERVER-ANCHORED", GBPUSD: "FAIL", USDJPY: "PASS", XAGUSD: "FAIL" } }).entries;
    assert.equal(serverAnchored.find((e) => e.id === "eurusd-h1")!.status, "excluded");
    assert.equal(serverAnchored.find((e) => e.id === "gbpusd-h1")!.status, "excluded");
    assert.equal(serverAnchored.find((e) => e.id === "usdjpy-h1")!.status, "admitted");
    assert.equal(serverAnchored.find((e) => e.id === "xagusd-h1")!.status, "admitted", "XAGUSD stays admitted by its weekly open");
    // a close PASS cannot be used when the gate failed, even if a verdict string says PASS
    const gateFailed = buildRegistry(cut, open, { valid: false, verdicts: { EURUSD: "PASS", GBPUSD: "PASS", USDJPY: "PASS", XAGUSD: "PASS" } }).entries;
    assert.equal(gateFailed.find((e) => e.id === "eurusd-h1")!.status, "excluded");
  });

  it("ALFRED-derived files are WITHHELD for terms reasons (FRED Legal clause p), never silently admitted; CFTC states its public-domain terms", () => {
    assert.equal(FRED_TERMS_CLEARED, false);
    for (const id of ["dfii10-alfred", "dtwexbgs-alfred", "cpiaucsl-alfred", "payems-alfred"]) {
      const e = byId(id)!;
      assert.equal(e.status, "withheld-terms", id);
      assert.match(e.reason, /clause [(]p[)]/, id);
    }
    assert.match(byId("cftc-cmx-gold-verified-2019-12")!.reason, /public domain/);
    assert.equal(byId("cftc-cmx-gold-verified-2019-12")!.status, "admitted");
  });

  it("every admitted XAUUSD bar source carries the clock caveat for the weeks where the US and EU calendars disagree", () => {
    for (const f of ["m15", "m30", "h1", "h4", "d1", "w1"]) assert.match((byId(`xauusd-${f}`)!.caveats ?? []).join(" "), /uncertain by up to 1 hour/, f);
  });

  it("every entry states a clock, an availability rule and a status", () => {
    for (const e of entries) {
      assert.ok(e.clock && e.availability && e.status && e.path, e.id);
    }
    assert.equal(new Set(entries.map((e) => e.id)).size, entries.length, "ids are unique");
  });
});

describe("against the local data (skipped when it is not on this machine)", () => {
  it("the sealed cut equals the one recomputed by the original rule", { skip: !HAVE_XAU }, () => {
    assert.equal(computeSeal(loadSeries("1H")).cutEpoch, cut.epoch);
  });

  it("raw XAUUSD files still match the hashes pinned in oos-seal.json", { skip: !HAVE_XAU }, () => {
    const pins = (JSON.parse(readFileSync(new URL("../research/reports/oos-seal.json", import.meta.url), "utf8")) as { datasetHashes: Record<string, string> }).datasetHashes;
    const now = hashRawData()!;
    for (const [k, v] of Object.entries(pins)) assert.equal(now[k], v, k);
  });

  it("the deep loader returns exactly what feed.loadSeries + developmentSeries return (XAUUSD H1 and D1)", { skip: !HAVE_XAU }, () => {
    for (const [file, tf, period] of [["H1", "1H", 3600], ["D1", "1D", 86400]] as const) {
      const old = developmentSeries(loadSeries(tf), cut.epoch, period);
      const mine = loadDevelopment(xauUrl(file), "XAUUSD", tf, cut.epoch).series;
      assert.deepEqual(mine.candles, old.candles, file);
      assert.deepEqual(mine.spreadUsd, old.spreadUsd, file);
      assert.deepEqual(mine.offsetHours, old.offsetHours, file);
      assertDevelopment(mine, cut.epoch, period);
    }
  });

  it("every admitted-or-pending bar source loads, passes assertDevelopment and has no reserve row", { skip: !HAVE_XAU }, () => {
    const { entries } = buildRegistry(cut, null);
    for (const e of entries.filter((x) => x.kind === "bars" && x.facts.present === true && x.status !== "excluded")) {
      assert.equal(e.facts.invalidBars, 0, `${e.id} invalid bars`);
      assert.ok((e.facts.developmentBars as number) > 0, e.id);
      assert.ok(Date.parse(e.facts.lastBarCloseUtc as string) <= cut.epoch * 1000, `${e.id} last close`);
    }
  });

  it("macro and positioning sources have no record available after the cut", { skip: !existsSync(new URL("../research/data/fred/phase-08-6/DFII10-initial-development.csv", import.meta.url)) }, () => {
    const { entries } = buildRegistry(cut, null);
    for (const e of entries.filter((x) => (x.kind === "macro" || x.kind === "positioning") && (x.status === "admitted" || x.status === "withheld-terms") && x.facts.present === true)) {
      assert.equal(e.facts.droppedAfterCut, 0, e.id);
      assert.ok(Date.parse((e.facts.latestAvailableAtUtc as string | undefined) ?? "1970-01-01") <= cut.epoch * 1000, e.id);
    }
  });

  it("the committed registry report still matches the files on disk", { skip: !HAVE_XAU || !existsSync(new URL("../research/reports/deep-source-registry.json", import.meta.url)) }, () => {
    const report = JSON.parse(readFileSync(new URL("../research/reports/deep-source-registry.json", import.meta.url), "utf8")) as { sources: Array<{ id: string; facts: Record<string, unknown> }> };
    const tz = JSON.parse(readFileSync(new URL("../research/reports/deep-timezone-validation-fx.json", import.meta.url), "utf8")) as { verdicts: Record<string, "PASS" | "FAIL" | "INCONCLUSIVE"> };
    const close = JSON.parse(readFileSync(new URL("../research/reports/deep-timezone-friday-close.json", import.meta.url), "utf8")) as { testValidity: { valid: boolean }; verdicts: Record<string, string> };
    const now = buildRegistry(cut, tz.verdicts, { valid: close.testValidity.valid, verdicts: close.verdicts }).entries;
    for (const r of report.sources) {
      const e = now.find((x) => x.id === r.id);
      assert.ok(e, r.id);
      if (r.facts.present === true && e!.facts.present === true) assert.equal(e!.facts.sha256Bytes, r.facts.sha256Bytes, `${r.id} changed on disk since the registry report`);
    }
  });

  it("the cross-market files are read from the git-ignored folder only", { skip: !HAVE_FX }, () => {
    assert.ok(CROSS_RAW.pathname.endsWith("evaluation/cross-market/data/"));
  });
});

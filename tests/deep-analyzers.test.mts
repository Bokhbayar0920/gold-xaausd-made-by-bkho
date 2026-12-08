// Deep Research Engine P2: the Technical, Regime, Volume and Microstructure analyzers. The central property is AS-OF INVARIANCE: the
// snapshot at bar i computed from a series cut after bar i equals the snapshot from the full series (no look-ahead). Missing values stay
// null/explicit. Data-dependent checks skip when the git-ignored history is absent.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { indexAsOf, prepare, holesInLast } from "../research/deep/context.mts";
import type { DeepSeries } from "../research/deep/gate.mts";
import { loadCut } from "../research/deep/gate.mts";
import { loadDevelopment, xauUrl } from "../research/deep/loader.mts";
import { microAt, spreadCensus } from "../research/deep/microstructure.mts";
import { REGIME_CONSTANTS, clockUncertain, regimeAt, sessionsAt } from "../research/deep/regime.mts";
import { technicalAt } from "../research/deep/technical.mts";
import { volumeAt } from "../research/deep/volume.mts";

const at = (iso: string) => Date.parse(iso) / 1000;

function synthetic(n: number, seed = 5): DeepSeries {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
  const candles: DeepSeries["candles"] = [];
  let price = 1500;
  let t = at("2019-03-04T00:00:00Z");
  for (let i = 0; i < n; i++) {
    const open = price;
    const close = open + rnd() * 6;
    candles.push({ time: t, open, close, high: Math.max(open, close) + Math.abs(rnd()) * 2, low: Math.min(open, close) - Math.abs(rnd()) * 2 });
    price = close;
    t += 3600;
    if (new Date(t * 1000).getUTCDay() === 6) t += 48 * 3600; // skip Saturday and Sunday
  }
  return {
    tf: "1H",
    symbol: "SYN",
    point: 0.01,
    candles,
    offsetHours: candles.map(() => 2),
    spreadUsd: candles.map((_, i) => (i % 7 === 0 ? 0 : 0.2 + Math.abs(rnd()) * 0.2)),
    tickVolume: candles.map((_, i) => (i % 11 === 0 ? 0 : 50 + Math.floor(Math.abs(rnd()) * 400))),
  };
}
const cutAfter = (s: DeepSeries, i: number): DeepSeries => ({ ...s, candles: s.candles.slice(0, i + 1), offsetHours: s.offsetHours.slice(0, i + 1), spreadUsd: s.spreadUsd.slice(0, i + 1), tickVolume: s.tickVolume.slice(0, i + 1) });

describe("as-of invariance: the snapshot at bar i never depends on later bars", () => {
  const s = synthetic(900);
  const full = prepare(s);
  for (const i of [3, 30, 60, 120, 331, 599, 750, 899]) {
    it(`bar ${i}`, () => {
      const part = prepare(cutAfter(s, i));
      assert.deepEqual(technicalAt(full, i), technicalAt(part, i), "technical");
      assert.deepEqual(regimeAt(full, i), regimeAt(part, i), "regime");
      assert.deepEqual(volumeAt(full, i), volumeAt(part, i), "volume");
      assert.deepEqual(microAt(full, i), microAt(part, i), "microstructure");
    });
  }
});

describe("missing stays missing", () => {
  const s = synthetic(400);
  const p = prepare(s);
  it("an early bar reports what it cannot compute instead of a number", () => {
    const t = technicalAt(p, 10);
    assert.equal(t.status, "partial");
    assert.equal(t.facts.adx14, null);
    assert.equal(t.facts.ema50, null);
    assert.ok(t.missing.some((m) => /adx14/.test(m)));
    assert.equal(regimeAt(p, 10).facts.trend.band, null);
    assert.equal(regimeAt(p, 10).facts.volatilityPercentile.value, null);
  });
  it("spread 0 is 'not recorded': null and status missing, never a zero cost", () => {
    const i = 70; // 70 % 7 === 0
    assert.equal(s.spreadUsd[i], 0);
    const m = microAt(p, i);
    assert.equal(m.status, "missing");
    assert.equal(m.facts.spread, null);
    assert.equal(m.facts.spreadToAtr, null);
    assert.equal(regimeAt(p, i).facts.spread.recorded, false);
  });
  it("zero tick volume is 'not recorded' and relative volume is null for that bar", () => {
    const i = 66; // 66 % 11 === 0
    assert.equal(s.tickVolume[i], 0);
    const v = volumeAt(p, i);
    assert.equal(v.facts.tickVolumeRecorded, false);
    assert.equal(v.facts.relativeToPrev20, null);
    assert.match(v.facts.kind, /not traded volume/);
  });
  it("the news regime is 'unknown', never 'calm', and a regime result is never 'ok'", () => {
    const r = regimeAt(p, 300);
    assert.equal(r.facts.news.status, "unknown");
    assert.equal(r.status, "partial");
    assert.ok(r.missing.some((m) => /news/.test(m)));
  });
  it("every result carries its conventions with a source, a tag and 'none in the source' evidence where the books give none", () => {
    for (const r of [technicalAt(p, 300), regimeAt(p, 300), volumeAt(p, 300), microAt(p, 300)]) {
      assert.ok(r.conventions.length > 0, r.module);
      for (const c of r.conventions) assert.ok(c.source.length > 20 && c.tag && c.evidence && c.use, `${r.module}: ${c.name}`);
    }
  });
});

describe("sessions and the clock follow each centre's own daylight saving", () => {
  it("the same UTC hour is New York morning in summer and not in winter", () => {
    assert.ok((sessionsAt(at("2019-07-15T12:00:00Z")).names as string[]).includes("newYork")); // 08:00 EDT
    assert.ok(!(sessionsAt(at("2019-01-15T12:00:00Z")).names as string[]).includes("newYork")); // 07:00 EST
  });
  it("London and New York shift on different dates (a week where the US is on DST and Europe is not)", () => {
    const s = sessionsAt(at("2019-03-20T12:00:00Z"));
    assert.equal(s.usDst, true);
    assert.equal(s.euDst, false);
    assert.equal(s.londonLocalHour, 12);
    assert.equal(s.newYorkLocalHour, 8);
  });
  it("off-hours and Asia", () => {
    assert.deepEqual(sessionsAt(at("2019-07-15T03:00:00Z")).names, ["asia"]);
    assert.equal(sessionsAt(at("2019-07-15T21:00:00Z")).names, "off-hours");
  });
  it("clock uncertainty marks the US/EU-disagreement weeks before 2021 only", () => {
    assert.equal(clockUncertain(at("2019-03-20T12:00:00Z")), true);
    assert.equal(clockUncertain(at("2019-07-01T12:00:00Z")), false);
    assert.equal(clockUncertain(at("2022-03-20T12:00:00Z")), false);
    assert.equal(clockUncertain(at("2019-10-30T12:00:00Z")), true);
  });
  it("bars longer than one hour carry no session label", () => {
    const s = { ...synthetic(100), tf: "4H" as const };
    assert.equal(regimeAt(prepare(s), 60).facts.session.names, null);
  });
});

describe("conventions and thresholds are the engine's existing ones, not tuned", () => {
  it("ADX 20/25 and 0.5 ATR", () => {
    assert.equal(REGIME_CONSTANTS.adxWeakBelow, 20);
    assert.equal(REGIME_CONSTANTS.adxStrongAtOrAbove, 25);
    assert.equal(REGIME_CONSTANTS.spreadToAtrFlag, 0.5);
  });
  it("indexAsOf returns the last bar that had closed", () => {
    const s = synthetic(50);
    const t = s.candles[10].time;
    assert.equal(indexAsOf(s, t + 3600), 10);
    assert.equal(indexAsOf(s, t + 3599), 9);
    assert.equal(indexAsOf(s, s.candles[0].time), -1);
  });
  it("holes (a gap over one period but under a weekend) are counted; weekends are not", () => {
    const s = synthetic(120);
    const c = s.candles.slice();
    const drop = 100;
    const cut2: DeepSeries = { ...s, candles: c.filter((_, i) => i !== drop), offsetHours: s.offsetHours.filter((_, i) => i !== drop), spreadUsd: s.spreadUsd.filter((_, i) => i !== drop), tickVolume: s.tickVolume.filter((_, i) => i !== drop) };
    assert.equal(holesInLast(prepare(s), 119, 50), 0);
    assert.equal(holesInLast(prepare(cut2), 118, 50), 1);
  });
});

describe("descriptive only: no analyzer reads ahead or computes a forward return", () => {
  const files = ["context", "technical", "regime", "volume", "microstructure"].map((f) => [f, readFileSync(new URL(`../research/deep/${f}.mts`, import.meta.url), "utf8")] as const);
  it("no analyzer indexes an array ahead of the as-of bar", () => {
    for (const [f, src] of files) {
      const code = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      assert.doesNotMatch(code, /\[\s*(i|idx|index)\s*\+\s*\d/, `${f}.mts indexes ahead of the as-of bar`);
    }
  });
  it("no analyzer mentions a forward return, outcome, profit or backtest in code", () => {
    for (const [f, src] of files) {
      const code = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""');
      assert.doesNotMatch(code, /\b(forward|outcome|profit|backtest|winRate|futureReturn)\w*/i, `${f}.mts`);
    }
  });
});

describe("spread census", () => {
  it("counts recorded spreads per year and per UTC hour without treating zero as a value", () => {
    const p = prepare(synthetic(300));
    const c = spreadCensus(p);
    const rec = p.s.spreadUsd.filter((x) => x > 0).length;
    assert.equal(Object.values(c.byYear).reduce((a, y) => a + y.recorded, 0), rec);
    assert.equal(Object.values(c.byUtcHour).reduce((a, y) => a + y.recorded, 0), rec);
  });
});

describe("on the real XAUUSD development data (skipped when absent)", () => {
  const have = existsSync(xauUrl("H1"));
  it("as-of invariance on real H1 bars and no snapshot reaches past the cut", { skip: !have }, () => {
    const cut = loadCut();
    const s = loadDevelopment(xauUrl("H1"), "XAUUSD", "1H", cut.epoch).series;
    const full = prepare(s);
    for (const i of [2000, 40_000, s.candles.length - 1]) {
      const part = prepare(cutAfter(s, i));
      assert.deepEqual(technicalAt(full, i), technicalAt(part, i), `technical ${i}`);
      assert.deepEqual(regimeAt(full, i), regimeAt(part, i), `regime ${i}`);
      assert.deepEqual(volumeAt(full, i), volumeAt(part, i), `volume ${i}`);
      assert.deepEqual(microAt(full, i), microAt(part, i), `micro ${i}`);
    }
    const last = technicalAt(full, s.candles.length - 1);
    assert.ok(Date.parse(last.asOfUtc) <= cut.epoch * 1000);
  });
});

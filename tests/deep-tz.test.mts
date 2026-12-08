// Deep Research Engine P1: the weekly-open timezone test (research/deep/tz.mts). Synthetic fixtures always run; the XAUUSD check
// that reproduces the frozen development exceptions skips when the git-ignored data is absent.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { serverOffsetHours } from "../research/src/time.mts";
import { loadCut, type DeepSeries } from "../research/deep/gate.mts";
import { loadDevelopment, xauUrl } from "../research/deep/loader.mts";
import { PASS_RULE, euDst, evaluateWeeklyOpens, usDst, weeklyOpens } from "../research/deep/tz.mts";

const at = (iso: string) => Date.parse(iso) / 1000;
const HOUR = 3600;

/** Server offset consistent with research/src/time.mts for a given UTC instant. */
const offFor = (utc: number): number => ([2, 3].find((o) => serverOffsetHours(utc + o * HOUR) === o) as number) ?? 2;

/**
 * Synthetic H1 series with one Friday bar and one Sunday-open bar per week. `openMinute(sundayUtcMs)` is the UTC minute
 * after 00:00 of the weekly open; the real DST calendars decide the regime of each week.
 */
function series(from: number, to: number, openMinute: (sundayOpenNoonMs: number) => number): DeepSeries {
  const candles: DeepSeries["candles"] = [];
  const offsetHours: number[] = [];
  let sunday = Date.UTC(from, 0, 1);
  sunday += ((7 - new Date(sunday).getUTCDay()) % 7) * 86_400_000;
  for (; new Date(sunday).getUTCFullYear() <= to; sunday += 7 * 86_400_000) {
    const open = sunday / 1000 + openMinute(sunday + 22 * HOUR * 1000) * 60;
    // a trading week: the open, one bar a day (gaps under 30 h) and a Friday close; the next open follows a 49 h weekend
    for (const t of [open, open + 24 * HOUR, open + 48 * HOUR, open + 72 * HOUR, open + 96 * HOUR, open + 119 * HOUR]) {
      candles.push({ time: t, open: 1, high: 1, low: 1, close: 1 });
      offsetHours.push(offFor(t));
    }
  }
  return { tf: "1H", symbol: "SYN", point: 0.01, candles, offsetHours, spreadUsd: candles.map(() => 0), tickVolume: candles.map(() => 1) };
}

/** Open 22:00 UTC while the US is on DST and 23:00 otherwise (a metals-like venue); `shift` minutes added to the given regime. */
const rule = (dst: number, std: number, bumpDiscriminating = 0) => (ms: number) => {
  const base = usDst(ms) ? dst : std;
  return usDst(ms) && !euDst(ms) ? base + bumpDiscriminating : base;
};

describe("calendar helpers (independent of research/src/time.mts)", () => {
  it("US and EU DST dates", () => {
    assert.equal(usDst(Date.parse("2019-03-09T12:00:00Z")), false);
    assert.equal(usDst(Date.parse("2019-03-11T12:00:00Z")), true);
    assert.equal(euDst(Date.parse("2019-03-11T12:00:00Z")), false); // the three weeks where the calendars disagree
    assert.equal(euDst(Date.parse("2019-04-01T12:00:00Z")), true);
    assert.equal(usDst(Date.parse("2019-11-04T12:00:00Z")), false);
    assert.equal(euDst(Date.parse("2019-10-29T12:00:00Z")), false);
    assert.equal(usDst(Date.parse("2019-10-29T12:00:00Z")), true);
  });
});

describe("weekly-open test on synthetic broker clocks", () => {
  it("recovers the planned open time per regime (a metals-like 22:00/23:00 venue passes)", () => {
    const s = series(2011, 2019, rule(22 * 60, 23 * 60));
    const w = weeklyOpens(s);
    assert.equal(w.notSunday, 0);
    const r = evaluateWeeklyOpens(w.opens, w.notSunday);
    assert.equal(r.verdict, "PASS", r.reasons.join("; "));
    assert.equal(r.hDst, "22:00");
    assert.equal(r.hStd, "23:00");
    assert.deepEqual(r.newYorkLocal, { dst: "18:00", std: "18:00" });
    assert.ok(r.discriminating.weeks >= PASS_RULE.minDiscriminatingWeeks);
  });

  it("does NOT hardcode XAUUSD's 22:00/23:00: an FX-like 21:00/22:00 open passes too", () => {
    const r = evaluateWeeklyOpens(weeklyOpens(series(2011, 2019, rule(21 * 60, 22 * 60))).opens);
    assert.equal(r.verdict, "PASS", r.reasons.join("; "));
    assert.equal(r.hDst, "21:00");
  });

  it("fails when the server follows the wrong calendar in the discriminating weeks only", () => {
    const r = evaluateWeeklyOpens(weeklyOpens(series(2011, 2019, rule(22 * 60, 23 * 60, 60))).opens);
    assert.equal(r.verdict, "FAIL");
    assert.ok(r.reasons.some((x) => /US-DST\/EU-std/.test(x)));
    assert.equal(r.discriminating.matchingHDst, 0);
  });

  it("fails when the open does not move with US daylight saving", () => {
    const r = evaluateWeeklyOpens(weeklyOpens(series(2011, 2019, () => 22 * 60)).opens);
    assert.equal(r.verdict, "FAIL");
    assert.equal(r.shiftMinutes, 0);
  });

  it("is INCONCLUSIVE (not pass) with too few US-DST/EU-standard weeks", () => {
    const r = evaluateWeeklyOpens(weeklyOpens(series(2014, 2015, rule(22 * 60, 23 * 60))).opens);
    assert.equal(r.verdict, "INCONCLUSIVE");
    assert.ok(r.discriminating.weeks < PASS_RULE.minDiscriminatingWeeks);
  });

  it("ignores gaps shorter than 30 hours and counts non-Sunday reopenings separately", () => {
    const t0 = at("2012-06-01T20:00:00Z"); // Friday
    const times = [t0, t0 + 20 * HOUR, t0 + 62 * HOUR /* Monday 10:00 UTC after a 42 h gap */, t0 + 63 * HOUR];
    const candles = times.map((time) => ({ time, open: 1, high: 1, low: 1, close: 1 }));
    const s: DeepSeries = { tf: "1H", symbol: "SYN", point: 0.01, candles, offsetHours: times.map(offFor), spreadUsd: times.map(() => 0), tickVolume: times.map(() => 1) };
    const w = weeklyOpens(s);
    assert.equal(w.opens.length, 0);
    assert.equal(w.notSunday, 1, "the 20 h gap is ignored, the 42 h Monday reopen is counted as not-Sunday");
  });

  it("the pass rule is the one declared before the run", () => {
    assert.deepEqual({ ...PASS_RULE }, { minGapHours: 30, shiftMinutes: 60, minShareWithinState: 0.95, minShareDiscriminating: 0.9, minDiscriminatingWeeks: 20 });
  });
});

describe("validity of the test on XAUUSD development data (skipped without the data)", () => {
  it("reproduces exactly the frozen development exceptions: the weeks of 2012-03-12 and 2012-03-19", { skip: !existsSync(xauUrl("H1")) }, () => {
    const cut = loadCut();
    const l = loadDevelopment(xauUrl("H1"), "XAUUSD", "1H", cut.epoch);
    const w = weeklyOpens(l.series);
    const r = evaluateWeeklyOpens(w.opens, w.notSunday);
    assert.deepEqual(r.exceptions.map((e) => e.weekOpenServer).sort(), ["2012-03-12 02:00", "2012-03-19 02:00"]);
    assert.equal(r.hDst, "22:00");
    assert.equal(r.hStd, "23:00");
    assert.equal(r.verdict, "PASS", r.reasons.join("; "));
  });
});

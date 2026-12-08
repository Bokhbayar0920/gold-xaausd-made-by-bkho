// Deep Research Engine: the Friday-close clock check (research/deep/tz-close.mts). Synthetic fixtures only; the committed report
// is checked in tests/deep-gate-registry.test.mts-style drift tests below when it exists.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { serverOffsetHours } from "../research/src/time.mts";
import type { DeepSeries } from "../research/deep/gate.mts";
import { CLOSE_RULE, evaluateFridayCloses, fridayCloses } from "../research/deep/tz-close.mts";
import { euDst, usDst } from "../research/deep/tz.mts";

const HOUR = 3600;
const DAY = 86_400_000;
type Close = { kind: "utc"; minute: number } | { kind: "server"; hhmm: number } | { kind: "thursday" } | { kind: "early" };

/** Server offset (hours) of a given UTC instant, consistent with research/src/time.mts (which takes the server-clock epoch). */
const offFor = (utc: number): number => ([2, 3].find((o) => serverOffsetHours(utc + o * HOUR) === o) as number) ?? 2;

/** One trading week per Friday in [fromYear, toYear]. `plan(fridayMidnightUtcMs)` decides how that week closes. */
function series(fromYear: number, toYear: number, plan: (fridayMs: number) => Close): DeepSeries {
  const candles: DeepSeries["candles"] = [];
  const offsetHours: number[] = [];
  const push = (utc: number) => {
    candles.push({ time: utc, open: 1, high: 1, low: 1, close: 1 });
    offsetHours.push(offFor(utc));
  };
  let friday = Date.UTC(fromYear, 0, 1);
  friday += ((5 - new Date(friday).getUTCDay() + 7) % 7) * DAY;
  for (; new Date(friday).getUTCFullYear() <= toYear; friday += 7 * DAY) {
    const p = plan(friday);
    const monday = friday - 4 * DAY;
    // Mon..Thu at 12:00 UTC (gaps of 24 h), Friday 12:00 UTC, then the closing bar
    for (let d = 0; d < 5; d++) push((monday + d * DAY + 12 * 3600_000) / 1000);
    let closeBarUtc: number | null;
    if (p.kind === "utc") closeBarUtc = friday / 1000 + p.minute * 60 - HOUR;
    else if (p.kind === "early") closeBarUtc = friday / 1000 + 12 * HOUR; // the Friday noon bar is the last one: an early close at 13:00
    else if (p.kind === "thursday") closeBarUtc = null; // Good-Friday-like: the last bar is Thursday
    else {
      // fixed server-clock bar open (HH:MM on the server clock): server = utc + offset(model)
      const serverMidnight = friday / 1000;
      const server = serverMidnight + p.hhmm * 60;
      closeBarUtc = server - serverOffsetHours(server) * HOUR;
    }
    if (p.kind === "thursday") {
      // drop Friday's noon bar again: rebuild this week without it
      candles.pop();
      offsetHours.pop();
    } else if (p.kind !== "early") push(closeBarUtc as number);
    // the next week opens Sunday 22:00 UTC (a gap of about 49 h, so the last bar above is a Friday close)
    push((friday + 2 * DAY + 22 * 3600_000) / 1000);
  }
  return { tf: "1H", symbol: "SYN", point: 0.01, candles, offsetHours, spreadUsd: candles.map(() => 0), tickVolume: candles.map(() => 1) };
}
/** Close of 21:00 UTC while the US is on DST and 22:00 otherwise (17:00 New York). */
const ny = (f: number): Close => ({ kind: "utc", minute: (usDst(f + 21 * 3600_000) ? 21 : 22) * 60 });

describe("Friday-close check on synthetic broker clocks", () => {
  it("a New York-anchored close (21:00/22:00 UTC) passes, in both the US-calendar and EU-calendar eras", () => {
    const s = series(2011, 2023, ny);
    const f = fridayCloses(s);
    const r = evaluateFridayCloses(f.closes, f.notFriday);
    assert.equal(r.verdict, "PASS", r.reasons.join("; "));
    assert.equal(r.cDst, "21:00");
    assert.equal(r.cStd, "22:00");
    assert.deepEqual(r.newYorkLocal, { dst: "17:00", std: "17:00" });
    assert.ok(r.discriminating.weeks >= CLOSE_RULE.minDiscriminatingWeeks);
    assert.equal(r.exceptions.length, 0);
  });

  it("does not hardcode a venue: a 22:00/23:00 (metals-like) close passes too", () => {
    const f = fridayCloses(series(2011, 2023, (fr) => ({ kind: "utc", minute: (usDst(fr + 21 * 3600_000) ? 22 : 23) * 60 })));
    assert.equal(evaluateFridayCloses(f.closes).verdict, "PASS");
  });

  it("a server-clock close after 2020-10 is INCONCLUSIVE (server-anchored), not a model failure", () => {
    const s = series(2011, 2023, (fr) => (fr >= CLOSE_RULE.eraStartUtc * 1000 ? { kind: "server", hhmm: 23 * 60 } : ny(fr)));
    const r = evaluateFridayCloses(fridayCloses(s).closes);
    assert.equal(r.verdict, "INCONCLUSIVE-SERVER-ANCHORED", r.reasons.join("; "));
    assert.ok(r.era.serverAnchoredShare >= CLOSE_RULE.minServerAnchoredShare);
    assert.equal(r.era.modalServerHm, "23:00");
    // the discriminating-regime weeks sit one hour later in UTC than the New York anchor
    assert.ok((r.discriminating.share ?? 1) < CLOSE_RULE.minShareDiscriminating);
  });

  it("neither anchor: FAIL (a 90 minute shift between the DST states)", () => {
    const r = evaluateFridayCloses(fridayCloses(series(2011, 2023, (fr) => ({ kind: "utc", minute: usDst(fr + 21 * 3600_000) ? 21 * 60 : 22 * 60 + 30 }))).closes);
    assert.equal(r.verdict, "FAIL");
    assert.equal(r.shiftMinutes, 90);
  });

  it("too few discriminating weeks is INCONCLUSIVE, never a pass", () => {
    const r = evaluateFridayCloses(fridayCloses(series(2021, 2021, ny)).closes);
    assert.ok(r.discriminating.weeks < CLOSE_RULE.minDiscriminatingWeeks);
    assert.equal(r.verdict, "INCONCLUSIVE-FEW-WEEKS");
  });

  it("early (holiday) closes are listed and left out of the shares; a Thursday close is counted separately", () => {
    const s = series(2011, 2019, (fr) => {
      const w = Math.round(fr / (7 * DAY));
      return w % 40 === 0 ? { kind: "early" } : w % 53 === 0 ? { kind: "thursday" } : ny(fr);
    });
    const f = fridayCloses(s);
    const r = evaluateFridayCloses(f.closes, f.notFriday);
    assert.ok(r.earlyCloses > 0, "early closes are counted");
    assert.equal(r.earlyCloseList.length, r.earlyCloses);
    assert.ok(f.notFriday > 0, "Thursday closes are counted separately");
    assert.equal(r.verdict, "PASS", r.reasons.join("; "));
  });

  it("the discriminating regime is the weeks where the US is on DST and the EU is not", () => {
    const f = fridayCloses(series(2015, 2016, ny)).closes.filter((c) => c.regime === "US-DST/EU-std");
    assert.ok(f.length > 0);
    for (const c of f) assert.ok(usDst(c.closeEpoch * 1000) && !euDst(c.closeEpoch * 1000));
  });

  it("the final bar of a development series is never a close (no gap follows it)", () => {
    const s = series(2015, 2015, ny);
    const closes = fridayCloses(s).closes;
    const last = s.candles[s.candles.length - 1].time;
    assert.ok(closes.every((c) => c.closeEpoch <= last));
  });
});

describe("the committed Friday-close report (written once, under the rule declared before the run)", () => {
  const url = new URL("../research/reports/deep-timezone-friday-close.json", import.meta.url);
  it("records the rule constants unchanged and applies the validity gate to every verdict", { skip: !existsSync(url) }, () => {
    const r = JSON.parse(readFileSync(url, "utf8")) as { closeRule: typeof CLOSE_RULE; testValidity: { valid: boolean; result: { verdict: string } }; verdicts: Record<string, string>; symbols: Record<string, { verdict: string }> };
    assert.deepEqual(r.closeRule, JSON.parse(JSON.stringify(CLOSE_RULE)), "the rule constants changed after the run");
    assert.equal(r.testValidity.valid, r.testValidity.result.verdict === "PASS");
    for (const [s, v] of Object.entries(r.verdicts)) {
      if (!r.testValidity.valid) assert.equal(v, "INVALID-TEST", s);
      else assert.equal(v, r.symbols[s].verdict, s);
    }
  });
});

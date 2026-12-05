// Phase 06.3 tests: synthetic fixtures only, no files read.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Series } from "../research/src/feed.mts";
import { createReplay } from "../research/src/replay.mts";

const H = 3600;
const NO_CUT = 1e12; // finite: an infinite cutoff is rejected
const fixture = (n: number): Series => ({
  tf: "1H",
  candles: Array.from({ length: n }, (_, i) => ({ time: 1000 * H + i * H, open: i, high: i + 2, low: i - 1, close: i + 1 })),
  spreadUsd: Array(n).fill(0.3),
  offsetHours: Array(n).fill(2),
});

describe("offline replay", () => {
  it("reveals completed candles chronologically, one per step, then null", () => {
    const r = createReplay(fixture(5), NO_CUT);
    const times: number[] = [];
    for (let c = r.step(); c; c = r.step()) times.push(c.time);
    assert.deepEqual(times, [0, 1, 2, 3, 4].map((i) => 1000 * H + i * H));
    assert.ok(r.done() && r.step() === null);
  });

  it("enforces the development cutoff: bars closing after it (and a bar straddling it) are never revealed", () => {
    const cut = 1000 * H + 3 * H; // bars 0..2 close at or before the cut
    const r = createReplay(fixture(6), cut);
    const out: number[] = [];
    for (let c = r.step(); c; c = r.step()) out.push(c.open);
    assert.deepEqual(out, [0, 1, 2]);
    const straddle = createReplay(fixture(6), cut + H / 2); // bar 3 is still open at the cut
    let k = 0;
    while (straddle.step()) k++;
    assert.equal(k, 3);
  });

  it("exposes no future data: seen() and now() cover only revealed bars, and copies cannot alter the replay", () => {
    const r = createReplay(fixture(4), NO_CUT);
    assert.deepEqual(r.seen(), []);
    assert.equal(r.now(), null);
    r.step();
    r.step();
    assert.equal(r.seen().length, 2);
    assert.equal(r.now(), 1000 * H + 2 * H); // close of bar 1
    r.seen()[0].close = 999;
    const c = r.step()!;
    c.close = 999;
    assert.equal(r.seen()[0].close, 1);
    assert.equal(r.seen()[2].close, 3);
  });

  it("is deterministic and resettable, and does not mutate the input series", () => {
    const s = fixture(4);
    const before = JSON.stringify(s);
    const r = createReplay(s, NO_CUT);
    const run = () => {
      const o: number[] = [];
      for (let c = r.step(); c; c = r.step()) o.push(c.close);
      return o;
    };
    const a = run();
    r.reset();
    assert.deepEqual(run(), a);
    assert.equal(JSON.stringify(s), before);
  });

  it("rejects a non-finite cutoff and unordered or non-finite candle times", () => {
    const mk = (times: number[]): Series => {
      const cs = times.map((time) => ({ time, open: 1, high: 2, low: 1, close: 1 }));
      return { tf: "1H", candles: cs, spreadUsd: cs.map(() => 0.3), offsetHours: cs.map(() => 2) };
    };
    for (const c of [NaN, Infinity]) assert.throws(() => createReplay(mk([0, 3600]), c));
    assert.throws(() => createReplay(mk([0, 10800, 3600]), 7200));
    assert.throws(() => createReplay(mk([0, Infinity]), 7200));
    assert.equal(createReplay(mk([0, 3600, 7200]), 7200).step()?.time, 0);
  });
});

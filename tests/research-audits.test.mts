// Phase 01: the audit tools themselves are tested, so a clean finding means "nothing was found", not "the audit cannot
// find anything". Data here is the synthetic market of tests/fixtures (CI has no MT5 history); it is used only to test
// properties, never to report results.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChartTimeframe } from "../lib/candles.ts";
import type { Candle } from "../lib/types.ts";
import { engineOutcome, lookaheadAudit, repaintStats, sampleInstants, scan, strictOutcome, type Cand, type Poll } from "../research/src/audits.mts";
import { sliceAt, type Series } from "../research/src/feed.mts";
import { TIMEFRAME_SECONDS } from "../lib/candles.ts";
import { scanTimeframe } from "../lib/signal/setups/engine.ts";
import { syntheticMarket } from "./fixtures/market.mts";

const END = Date.parse("2026-12-02T15:07:00Z") / 1000;
const series = (tf: ChartTimeframe, candles: Candle[]): Series => ({ tf, candles, spreadUsd: candles.map(() => 0.2), offsetHours: candles.map(() => 2) });
const PAIRS: [ChartTimeframe, ChartTimeframe][] = [
  ["1m", "15m"],
  ["5m", "1H"],
  ["15m", "1H"],
];

describe("look-ahead audit", () => {
  it("finds no future dependence in the production engines (Strict Trend and Range) on synthetic markets", () => {
    let seen = 0;
    for (const seed of [11, 23, 37, 41, 59]) {
      const bars = syntheticMarket(seed, END);
      for (const [tf, dirTf] of PAIRS) {
        const trade = series(tf, bars[tf]!);
        const dir = series(dirTf, bars[dirTf]!);
        for (const kind of ["trend", "range"] as const) {
          const r = lookaheadAudit(kind, trade, dir, sampleInstants(trade, 40, seed), 0.3);
          assert.equal(r.instantsWithDifferences, 0, `${kind} ${tf} seed ${seed}: ${JSON.stringify(r.examples)}`);
          assert.ok(r.instantsCompared > 0);
          seen += r.setupsSeen;
        }
      }
    }
    assert.ok(seen > 20, `the property was exercised on ${seen} setups`);
  });

  it("would catch a rule that peeks: a deliberately look-ahead scan is flagged", () => {
    const peeking: typeof scan = (kind, tf, bars, dirBars, now, spread) => {
      const r = scan(kind, tf, bars, dirBars, now, spread);
      const last = bars[bars.length - 1];
      const prev = bars[r.closed - 1];
      // invents a setup only when the final bar of the array is above the last closed one: true only with future bars
      if (last.close > prev.close + 0.5) r.cands.push({ id: `${tf}:flag:long:${prev.time}`, side: "long", pattern: "flag", barTime: prev.time, entry: 1, stop: 0, target: 3, outcome: null });
      return r;
    };
    let flagged = 0;
    for (const seed of [11, 23, 37]) {
      const bars = syntheticMarket(seed, END);
      const trade = series("5m", bars["5m"]!);
      const dir = series("1H", bars["1H"]!);
      flagged += lookaheadAudit("trend", trade, dir, sampleInstants(trade, 60, seed), 0.3, 200, peeking).instantsWithDifferences;
    }
    assert.ok(flagged > 0, "the audit detected the injected look-ahead");
  });

  it("the live-shaped slice never contains a bar's future: a forming bar is flat at its open", () => {
    const bars = syntheticMarket(11, END);
    const s = series("5m", bars["5m"]!);
    const k = 2000;
    const now = s.candles[k].time + 90; // 90 s into bar k
    const { bars: live, forming, last } = sliceAt(s, now);
    assert.equal(last, k);
    assert.equal(forming, true);
    const tail = live[live.length - 1];
    assert.deepEqual([tail.high, tail.low, tail.close], [s.candles[k].open, s.candles[k].open, s.candles[k].open]);
    assert.ok(live.every((c) => c.time <= now));
  });
});

describe("repainting statistics", () => {
  const cand = (id: string, entry = 100): Cand => ({ id, side: "long", pattern: "flag", barTime: Number(id.split(":").at(-1)), entry, stop: entry - 2, target: entry + 4, outcome: null });
  const poll = (lastClosedTime: number, ...cands: Cand[]): Poll => ({ fromTime: 900, lastClosedTime, cands: new Map(cands.map((c) => [c.id, c])) });

  it("separates stable, late, vanished and level-changing setups", () => {
    const steady = cand("5m:flag:long:1000");
    const gone = cand("5m:flag:long:1030");
    const late = cand("5m:flag:long:1060");
    const moved = cand("5m:flag:long:1120", 100);
    const polls = [
      poll(1120, steady, gone, moved), // `late` is in the window but not shown yet
      poll(1180, steady, gone, late, { ...moved, entry: 100.1 }),
      poll(1240, steady, late, { ...moved, entry: 100.2 }), // `gone` dropped while its trigger bar is still in the window
    ];
    const r = repaintStats("trend", "5m", polls);
    assert.equal(r.distinctSetups, 4);
    assert.equal(r.stable, 2); // steady, and moved (its levels moved but it was always shown)
    assert.equal(r.flickered, 2);
    assert.equal(r.appearedLate, 1);
    assert.equal(r.vanishedEarly, 1);
    assert.equal(r.levelsChanged, 1);
    assert.ok(Math.abs((r.levelDriftUsd.max ?? 0) - 0.2) < 1e-9);
  });
});

describe("transaction-cost accounting model", () => {
  const bar = (high: number, low: number): Candle => ({ time: 0, open: (high + low) / 2, high, low, close: (high + low) / 2 });
  const c = (side: "long" | "short", entry: number, stop: number, target: number): Cand => ({ id: "x", side, pattern: "flag", barTime: 0, entry, stop, target, outcome: null });
  const SPREAD = 0.3;

  it("long: the engine's bid-based tracking IS broker execution (stop and target on the bid)", () => {
    const long = c("long", 100.3, 95, 110);
    for (const b of [bar(110.1, 99), bar(100, 94.9), bar(104.9, 95.1), bar(109.9, 95.0)]) {
      const bars = [bar(100, 100), b];
      assert.equal(engineOutcome("long", long, bars, 0, 5), strictOutcome("long", long, bars, 0, SPREAD, 5));
    }
  });

  it("short: the engine tracks the stop and the target on the bid, a broker buys back at the ask (one spread worse)", () => {
    const short = c("short", 99.7, 105, 90);
    // bid high 104.9 never reaches 105, but the ask (104.9 + 0.3) does: the broker stops the trade out, the engine does not
    assert.equal(engineOutcome("short", short, [bar(100, 100), bar(104.9, 99)], 0, 5), null);
    assert.equal(strictOutcome("short", short, [bar(100, 100), bar(104.9, 99)], 0, SPREAD, 5), "stop");
    // bid low 89.9 is through the target, but the ask (90.2) is not: the engine books a win the broker does not give
    assert.equal(engineOutcome("short", short, [bar(100, 100), bar(99, 89.9)], 0, 5), "target");
    assert.equal(strictOutcome("short", short, [bar(100, 100), bar(99, 89.9)], 0, SPREAD, 5), null);
  });
});

describe("known production behaviours the audit found (pinned so a fix is noticed)", () => {
  it("Phase 01 finding: with no forming bar (market closed) the newest CLOSED bar is never evaluated for a trigger", () => {
    // scanTimeframe assumes its last bar is still forming (engine.ts: `closed = bars.length - 1`). When the feed ends on a
    // closed bar (weekend, daily break) that bar is skipped until the next bar opens, by which time an alert is stale.
    const bars = syntheticMarket(11, END);
    const tf = "15m" as const;
    const period = TIMEFRAME_SECONDS[tf];
    const trade = bars[tf]!;
    const now = trade[trade.length - 1].time + period + 5; // every bar in the array is closed
    const r = scanTimeframe(tf, trade, "1H", bars["1H"]!, now, 0.3);
    assert.equal(r.closed, trade.length - 1, "the newest closed bar is treated as forming");
    // and with a real forming bar appended, the same bar IS evaluated
    const forming = { time: now - 5, open: 1, high: 1, low: 1, close: 1 };
    const r2 = scanTimeframe(tf, [...trade, forming], "1H", bars["1H"]!, now, 0.3);
    assert.equal(r2.closed, trade.length);
  });
});

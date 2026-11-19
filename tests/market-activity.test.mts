// Market Activity (lib/signal/activity): supplementary, informational, isolated.
//   - causal: events before a moment are identical with or without later bars;
//   - statuses: developing → confirmed, invalidated the moment the cancel level is crossed (closed bar
//     or live price), expired after 12 bars;
//   - noise control: cooldown, same-level merge, alternating opposite events → one two-way state;
//   - statistics: symmetric $5 race, complete windows only, 50% baseline, net after costs;
//   - stale watchlist items are marked invalidated outside the frozen engine;
//   - never a BUY / SELL, Free gets no levels, nothing alerts, and the frozen engine is untouched.
// Run: npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ACTIVITY_CONFIG, denoise, detectChart, marketActivity, resolveStatus, twoWay } from "../lib/signal/activity/detect.ts";
import { reading } from "../lib/signal/activity/reading.ts";
import { guardWatchlist } from "../lib/signal/activity/watchlist-guard.ts";
import { toPreviewActivity } from "../lib/signal/redact.ts";
import { dmi, ema } from "../lib/signal/setups/ta.ts";
import type { EarlySetup } from "../lib/signal/multi/types.ts";
import type { Candle } from "../lib/types.ts";
import { syntheticMarket } from "./fixtures/market.mts";
import { Tape } from "./fixtures/bars.mts";

const END = Date.parse("2026-12-02T15:07:00Z") / 1000;

/** 60 quiet 5m bars around 4000, then the given bars. */
function tape(after: [number, number, number, number][]) {
  const t = new Tape(300).flat(60, 4000, 2, 0.8);
  for (const b of after) t.add(...b);
  return t;
}
const ctx = (bars: Candle[]) => {
  const closes = bars.map((b) => b.close);
  return { e9: ema(closes, 9), e21: ema(closes, 21), atr: dmi(bars).atr };
};

describe("market activity: detection", () => {
  it("a sweep of the prior 1-hour low that closes back above it is a liquidity-sweep event with its levels", () => {
    const t = tape([[4000, 4000.4, 3996.5, 3999.6]]);
    const ev = detectChart("5m", t.bars, t.bars.length).filter((e) => e.index === t.bars.length - 1);
    const sweep = ev.find((e) => e.kind === "liquidity-sweep");
    assert.ok(sweep, JSON.stringify(ev.map((e) => e.kind)));
    assert.equal(sweep!.invalidationLevel, 3996.5, "cancel = the sweep low");
    assert.ok(sweep!.referenceLevel > 3996.5 && sweep!.referenceLevel < 4000);
    assert.equal(sweep!.detectionPrice, 3999.6);
    assert.ok(!/\b(BUY|SELL)\b/i.test(sweep!.description + sweep!.invalidation), "describes, doesn't recommend");
  });

  it("no look-ahead: events up to a moment are identical with or without the later bars", () => {
    for (const seed of [11, 37]) {
      const b5 = syntheticMarket(seed, END)["5m"]!;
      const cut = b5.length - 200;
      const a = detectChart("5m", b5.slice(0, cut), cut).map((e) => `${e.id}|${e.referenceLevel}|${e.invalidationLevel}|${e.status}`);
      const b = detectChart("5m", b5, b5.length)
        .filter((e) => e.index < cut)
        .map((e) => `${e.id}|${e.referenceLevel}|${e.invalidationLevel}|${e.status}`);
      assert.deepEqual(b, a, `seed ${seed}`);
    }
  });
});

describe("market activity: status", () => {
  const sweepTape = (after: [number, number, number, number][]) => tape([[4000, 4000.4, 3996.5, 3999.6], ...after]);
  const sweepOf = (t: Tape) => detectChart("5m", t.bars, t.bars.length).find((e) => e.kind === "liquidity-sweep" && e.index === 60)!;

  it("invalidated as soon as a later closed bar trades beyond the cancel level", () => {
    const t = sweepTape([[3999.6, 4000, 3996.4, 3997]]);
    const { e9, e21, atr } = ctx(t.bars);
    const s = resolveStatus(sweepOf(t), t.bars, t.bars.length, e9, e21, atr);
    assert.equal(s.status, "invalidated");
  });

  it("invalidated at once by the live price, without waiting for a bar to close", () => {
    const t = sweepTape([[3999.6, 4000.2, 3998, 3999.8]]);
    const { e9, e21, atr } = ctx(t.bars);
    assert.notEqual(resolveStatus(sweepOf(t), t.bars, t.bars.length, e9, e21, atr, 3999).status, "invalidated");
    assert.equal(resolveStatus(sweepOf(t), t.bars, t.bars.length, e9, e21, atr, 3996.4).status, "invalidated");
  });

  it("expires after 12 bars when nothing cancelled it", () => {
    const quiet = Array.from({ length: 14 }, () => [3999.8, 4000.2, 3999.4, 3999.9] as [number, number, number, number]);
    const t = sweepTape(quiet);
    const { e9, e21, atr } = ctx(t.bars);
    assert.equal(resolveStatus(sweepOf(t), t.bars, t.bars.length, e9, e21, atr).status, "expired");
  });
});

describe("market activity: noise control", () => {
  const base = { tf: "5m" as const, detectedAt: "2026-12-02T10:00:00.000Z", status: "confirmed" as const, statusAt: "", detectionPrice: 4000, invalidationLevel: 3990, description: "", invalidation: "", merged: 0 };
  const ev = (index: number, kind: "liquidity-sweep" | "rejection", lean: 1 | -1, ref: number) => ({ ...base, id: `${kind}:${index}:${lean}`, kind, lean, index, referenceLevel: ref, detectedAt: new Date((1764666000 + index * 300) * 1000).toISOString() });
  const atr = new Array(200).fill(2);

  it("same kind near the same level within 12 bars is merged; within 3 bars it's a cooldown", () => {
    const out = denoise([ev(10, "liquidity-sweep", 1, 4000), ev(15, "liquidity-sweep", 1, 4000.3), ev(30, "liquidity-sweep", 1, 4010), ev(31, "liquidity-sweep", 1, 4020)], atr);
    assert.equal(out.length, 2);
    assert.equal(out[0].merged, 1, "the 4000.3 sweep 5 bars later merged into the first");
    assert.equal(out[1].referenceLevel, 4010, "the one 1 bar after it is dropped by the cooldown");
  });

  it("opposite events alternating within 6 bars collapse into one two-way state", () => {
    const list = [ev(10, "liquidity-sweep", 1, 4000), ev(13, "rejection", -1, 4008), ev(15, "liquidity-sweep", 1, 3999), ev(40, "rejection", -1, 4030)];
    const { states, members } = twoWay(list, [], "5m");
    assert.equal(states.length, 1);
    assert.equal(states[0].events, 3);
    assert.equal(members.size, 3);
    assert.ok(!members.has("rejection:40:-1"), "the isolated later event stays an event");
  });
});

describe("market activity: output", () => {
  const st = marketActivity({ bars: syntheticMarket(41, END), now: new Date(END * 1000) });

  it("statistics: symmetric race, 50% baseline, sample = completed windows, net = race result after costs", () => {
    assert.equal(st.status, "ok");
    assert.ok(st.stats.length > 0);
    for (const s of st.stats) {
      assert.equal(s.baseline, 0.5);
      assert.equal(s.raceDollars, ACTIVITY_CONFIG.raceDollars);
      if (s.sample > 0) {
        assert.ok(s.hitRate !== null && s.hitRate >= 0 && s.hitRate <= 1);
        const expected = Math.round(((2 * s.hitRate! - 1) * s.raceDollars - s.costDollars) * 100) / 100;
        assert.ok(Math.abs(s.netPerEvent! - expected) <= 0.06, `${s.kind}: ${s.netPerEvent} vs ${expected}`);
      } else assert.equal(s.hitRate, null);
    }
  });

  it("reliability reading: under 30 events too few; otherwise only a statistically clear difference from 50% counts", () => {
    const s = (sample: number, hitRate: number) => ({ kind: "range-edge" as const, tf: "15m" as const, sample, hitRate, baseline: 0.5 as const, netPerEvent: 0, raceDollars: 5, costDollars: 0.47, from: null, to: null });
    assert.equal(reading(s(20, 0.65)), "tooFew");
    assert.equal(reading(s(32, 0.63)), "noEdge", "63% of 32 is within chance");
    assert.equal(reading(s(124, 0.52)), "noEdge");
    assert.equal(reading(s(200, 0.6)), "above");
    assert.equal(reading(s(200, 0.4)), "below");
  });

  it("never a BUY / SELL recommendation, and the Free view has no levels and no lean", () => {
    assert.ok(!/\b(BUY|SELL)\b/.test(JSON.stringify(st)));
    const preview = toPreviewActivity(st);
    const json = JSON.stringify(preview);
    assert.ok(!/"lean"|"detectionPrice"|"referenceLevel"|"invalidationLevel"|"description"|"low"|"high"/.test(json));
    assert.equal(preview.locked, true);
    assert.equal(preview.events.length, st.events.length);
  });
});

describe("market activity: no look-ahead in statuses or statistics", () => {
  it("at a past moment, events, statuses and reliability statistics are identical whether or not later bars exist", () => {
    for (const seed of [11, 41]) {
      const full = syntheticMarket(seed, END);
      for (const back of [6 * 3600, 30 * 3600]) {
        const cut = Math.floor((END - back) / 300) * 300 + 7;
        const truncated = Object.fromEntries(Object.entries(full).map(([tf, b]) => [tf, b!.filter((c) => c.time < cut)]));
        const a = marketActivity({ bars: truncated, now: new Date(cut * 1000) });
        const b = marketActivity({ bars: full, now: new Date(cut * 1000) });
        const strip = (m: typeof a) => ({ events: m.events.map((e) => ({ ...e, statusAt: e.status === "invalidated" ? "" : e.statusAt })), twoWay: m.twoWay, stats: m.stats });
        assert.deepEqual(strip(b), strip(a), `seed ${seed}, ${back / 3600}h back`);
        assert.ok(a.stats.some((x) => x.sample > 0), "the statistics actually measured something");
      }
    }
  });

  it("every event carries exactly one of the four statuses (the panel lists only developing / confirmed as live)", () => {
    const st = marketActivity({ bars: syntheticMarket(37, END), now: new Date(END * 1000) });
    assert.ok(st.events.length > 0);
    assert.ok(st.events.every((e) => ["developing", "confirmed", "invalidated", "expired"].includes(e.status)));
  });
});

describe("stale PRE-SIGNALS (guard outside the engine)", () => {
  const item: EarlySetup = {
    id: "range-edge:15m:long:1",
    kind: "range-edge",
    tf: "15m",
    side: "long",
    regime: "ranging",
    status: "early",
    since: "2026-12-02T10:00:00.000Z",
    evidence: [],
    trigger: "",
    triggerLevel: 3990,
    invalidation: "",
    invalidationLevel: 3985,
    strategy: "mean-reversion",
  };
  const t0 = Date.parse(item.since) / 1000;
  const bar = (k: number, low: number): Candle => ({ time: t0 + k * 300, open: 3990, high: 3992, low, close: 3990 });

  it("marked invalidated when a 5m bar that closed after it formed crossed its cancel level", () => {
    assert.equal(guardWatchlist([item], [bar(0, 3988), bar(1, 3984.9)], t0 + 3600)[0].status, "invalidated");
    assert.equal(guardWatchlist([item], [bar(0, 3988), bar(1, 3986)], t0 + 3600)[0].status, "early");
  });

  it("…or when the live price is beyond it; a 5m bar still forming doesn't count", () => {
    assert.equal(guardWatchlist([item], [], t0 + 600, 3984)[0].status, "invalidated");
    assert.equal(guardWatchlist([item], [bar(1, 3980)], t0 + 400)[0].status, "early", "that bar hadn't closed");
  });
});

describe("isolation", () => {
  it("no alert path uses market activity", () => {
    for (const f of ["app/api/cron/setup-alerts/route.ts", "app/api/notifications/dispatch/route.ts", "lib/server/alert-dispatch.ts", "lib/alerts.ts"]) {
      assert.ok(!/activity/i.test(readFileSync(f, "utf8").replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), f);
    }
  });

  it("the frozen engine (lib/signal/multi, lib/signal/setups) still has the forward-test fingerprint", () => {
    const hash = createHash("sha256");
    for (const dir of ["lib/signal/multi", "lib/signal/setups"]) {
      for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts")).sort()) {
        hash.update(`${dir}/${f}\n`);
        hash.update(readFileSync(`${dir}/${f}`, "utf8").replace(/\r\n/g, "\n"));
      }
    }
    assert.equal(hash.digest("hex").slice(0, 16), "aaf38eb2b23a7cf9");
  });
});

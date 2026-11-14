// Free vs Premium: serializeSignalForTier never leaks a running setup's levels to Free, reveals
// them exactly once it closes (or the delay passes), and the lifetime statistics stay complete.
// Run: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DELAYED_STATUS_LABEL,
  TIER_RULES,
  alignmentSummary,
  filterHistoryForTier,
  resolveTier,
  serializeSignalForTier,
  type SetupSignal,
  type TimeframeAlignment,
} from "../lib/tier/access.ts";
import { lifetimeStats, replayOutcome } from "../lib/track/setup-track.ts";
import { alignmentAt, alignmentContext } from "../lib/track/alignment.ts";

const NOW = new Date("2026-11-20T12:00:00.000Z");
const min = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const TFS = ["1m", "5m", "15m", "30m", "1H", "4H", "1D", "1W"] as const;

const breakdown = (aligned: number): TimeframeAlignment[] =>
  TFS.map((tf, i) => ({
    tf,
    data: true,
    direction: i < aligned ? "up" : "mixed",
    aligned: i < aligned,
    strong: i < aligned,
    adx: 31.4,
    adxRising: true,
    diLeader: "plus",
    emaSide: "above",
    reason: `ADX 31.4 rising · +DI leads · close above the 20 EMA (${tf})`,
  }));

const signal = (over: Partial<SetupSignal> = {}): SetupSignal => ({
  id: "15m:flag:long:1763639100",
  side: "long",
  pattern: "flag",
  tf: "15m",
  directionTf: "1H",
  triggeredAt: min(10),
  entry: 4071.37,
  stopLoss: 4063.12,
  takeProfit: 4093.88,
  rewardToRisk: 2.73,
  outcome: "open",
  resolvedAt: null,
  rMultiple: null,
  priceBasis: "MT5:XAUUSD",
  breakdown: breakdown(8),
  ...over,
});

/** Every number of a signal's levels, as they would appear in JSON. */
const levelStrings = (s: SetupSignal) => [s.entry, s.stopLoss, s.takeProfit, s.rewardToRisk].map(String);

describe("serializeSignalForTier: Free, running and younger than the delay", () => {
  const open = signal();
  const out = serializeSignalForTier(open, "free", NOW);

  it("withholds entry, sl, tp, rr and the timeframe breakdown", () => {
    assert.equal(out.entry, null);
    assert.equal(out.sl, null);
    assert.equal(out.tp, null);
    assert.equal(out.rr, null);
    assert.equal(out.timeframeBreakdown, null);
    assert.equal(out.resultR, null);
    assert.equal(out.locked, true);
    assert.equal(out.status, "delayed");
    assert.equal(out.statusLabel, DELAYED_STATUS_LABEL);
    assert.equal(out.statusLabel, "Delayed (Free Tier) — Unlocks after close / 45m");
  });

  it("keeps what fired and when", () => {
    assert.equal(out.id, open.id);
    assert.equal(out.direction, "BUY");
    assert.equal(out.setupName, "Flag");
    assert.equal(out.detectedAt, open.triggeredAt);
    assert.equal(out.alignment.label, "8/8 Timeframes Aligned");
    assert.equal(out.unlocksAt, new Date(Date.parse(open.triggeredAt) + 45 * 60_000).toISOString());
  });

  it("leaks no level anywhere in the serialized payload (not even inside the breakdown text)", () => {
    const json = JSON.stringify(out);
    for (const v of levelStrings(open)) assert.ok(!json.includes(v), `"${v}" leaked: ${json}`);
    assert.ok(!json.includes("ADX 31.4"), "breakdown text leaked");
  });

  it("holds for SELL setups and every pattern, across many random levels", () => {
    const patterns = ["flag", "spike-high1", "high2-ema", "false-breakout", "perfect-order"] as const;
    for (let i = 0; i < 500; i++) {
      const long = i % 2 === 0;
      const entry = Math.round((3500 + Math.random() * 1500) * 100) / 100;
      const risk = Math.round((1 + Math.random() * 20) * 100) / 100;
      const s = signal({
        id: `5m:${patterns[i % 5]}:${long ? "long" : "short"}:${1763600000 + i}`,
        side: long ? "long" : "short",
        pattern: patterns[i % 5],
        entry,
        stopLoss: Math.round((long ? entry - risk : entry + risk) * 100) / 100,
        takeProfit: Math.round((long ? entry + 2.5 * risk : entry - 2.5 * risk) * 100) / 100,
        rewardToRisk: 2.5,
        triggeredAt: min(Math.random() * 44.9),
      });
      const o = serializeSignalForTier(s, "free", NOW);
      assert.equal(o.direction, long ? "BUY" : "SELL");
      assert.ok(o.locked && o.entry === null && o.sl === null && o.tp === null && o.rr === null && o.timeframeBreakdown === null);
      const json = JSON.stringify(o);
      for (const v of [s.entry, s.stopLoss, s.takeProfit].map((n) => n.toFixed(2))) assert.ok(!json.includes(v), `${v} leaked`);
    }
  });

  it("an unreadable trigger time stays locked rather than leaking", () => {
    const o = serializeSignalForTier(signal({ triggeredAt: "not a date" }), "free", NOW);
    assert.equal(o.locked, true);
    assert.equal(o.entry, null);
  });
});

describe("serializeSignalForTier: Free, closed or past the delay", () => {
  it("a closed WIN reveals the exact levels and the verified result", () => {
    const won = signal({ triggeredAt: min(20), outcome: "win", resolvedAt: min(5), rMultiple: 2.73 });
    const o = serializeSignalForTier(won, "free", NOW);
    assert.equal(o.locked, false);
    assert.equal(o.status, "closed");
    assert.deepEqual([o.entry, o.sl, o.tp, o.rr], [4071.37, 4063.12, 4093.88, 2.73]);
    assert.equal(o.outcome, "WIN");
    assert.equal(o.resultR, 2.73);
    assert.equal(o.resolvedAt, won.resolvedAt);
    assert.equal(o.timeframeBreakdown, null, "the breakdown stays Premium even after the close");
    assert.equal(o.statusLabel, "Closed — WIN +2.73R");
  });

  it("a closed LOSS reveals the levels and −1R", () => {
    const lost = signal({ side: "short", entry: 4071.37, stopLoss: 4079.62, takeProfit: 4048.86, outcome: "loss", resolvedAt: min(2), rMultiple: -1, triggeredAt: min(3) });
    const o = serializeSignalForTier(lost, "free", NOW);
    assert.equal(o.direction, "SELL");
    assert.deepEqual([o.entry, o.sl, o.tp], [4071.37, 4079.62, 4048.86]);
    assert.equal(o.outcome, "LOSS");
    assert.equal(o.resultR, -1);
  });

  it("a running setup unlocks at exactly the delay (44:59 still locked, 45:00 revealed)", () => {
    const just = serializeSignalForTier(signal({ triggeredAt: new Date(NOW.getTime() - 45 * 60_000 + 1000).toISOString() }), "free", NOW);
    assert.equal(just.locked, true);
    const at = serializeSignalForTier(signal({ triggeredAt: min(TIER_RULES.freeDelayMinutes) }), "free", NOW);
    assert.equal(at.locked, false);
    assert.equal(at.status, "open");
    assert.equal(at.entry, 4071.37);
    assert.equal(at.outcome, "OPEN");
    assert.equal(at.resultR, null);
  });
});

describe("serializeSignalForTier: Premium", () => {
  it("gets a brand-new setup's levels and the 8-timeframe breakdown at once", () => {
    const o = serializeSignalForTier(signal({ triggeredAt: min(0) }), "premium", NOW);
    assert.equal(o.locked, false);
    assert.deepEqual([o.entry, o.sl, o.tp, o.rr], [4071.37, 4063.12, 4093.88, 2.73]);
    assert.equal(o.timeframeBreakdown?.length, 8);
    assert.equal(o.statusLabel, "Live — running");
  });

  it("builds the response field by field: an unknown input field never passes through", () => {
    const o = serializeSignalForTier({ ...signal(), secret: "x" } as SetupSignal, "free", NOW);
    assert.ok(!("secret" in o));
    assert.ok(!("stopLoss" in o) && !("takeProfit" in o) && !("breakdown" in o));
  });
});

describe("history window and tier resolution", () => {
  it("Free lists the last 7 days, Premium everything", () => {
    const rows = [signal({ triggeredAt: min(60) }), signal({ triggeredAt: min(6.9 * 1440) }), signal({ triggeredAt: min(7.1 * 1440) }), signal({ triggeredAt: min(90 * 1440) })];
    assert.equal(filterHistoryForTier(rows, "free", NOW).length, 2);
    assert.equal(filterHistoryForTier(rows, "premium", NOW).length, 4);
  });

  it("the dev preview switch works outside production only; signed-out defaults to Free", () => {
    assert.equal(resolveTier({ premium: false }), "free");
    assert.equal(resolveTier({ premium: true, nodeEnv: "production" }), "premium");
    assert.equal(resolveTier({ premium: false, devOverride: "premium", nodeEnv: "production" }), "free");
    assert.equal(resolveTier({ premium: false, devOverride: "premium", nodeEnv: "development" }), "premium");
    assert.equal(resolveTier({ premium: true, devOverride: "free", nodeEnv: "development" }), "free");
    assert.equal(resolveTier({ premium: false, devOverride: "gold", nodeEnv: "development" }), "free");
  });
});

describe("lifetime statistics stay 100% intact", () => {
  const rows = [
    { outcome: "win" as const, r_multiple: 2.5 },
    { outcome: "loss" as const, r_multiple: -1 },
    { outcome: "loss" as const, r_multiple: -1 },
    { outcome: "win" as const, r_multiple: 3 },
    { outcome: "loss" as const, r_multiple: -1 },
    { outcome: "open" as const, r_multiple: null },
  ];
  it("counts every win, loss and open setup", () => {
    const s = lifetimeStats(rows);
    assert.equal(s.totalSetups, 6);
    assert.equal(s.wins, 2);
    assert.equal(s.losses, 3);
    assert.equal(s.open, 1);
    assert.equal(s.winRate, 0.4);
    assert.equal(s.netR, 2.5);
    assert.equal(s.profitFactor, 1.83);
    assert.equal(s.avgR, 0.5);
  });
  it("is not affected by the Free history window (old losses still count)", () => {
    const signals = [signal({ triggeredAt: min(60), outcome: "win", rMultiple: 2, resolvedAt: min(30) }), signal({ triggeredAt: min(30 * 1440), outcome: "loss", rMultiple: -1, resolvedAt: min(29 * 1440) })];
    const all = lifetimeStats(signals.map((s) => ({ outcome: s.outcome, r_multiple: s.rMultiple })));
    assert.equal(filterHistoryForTier(signals, "free", NOW).length, 1);
    assert.equal(all.losses, 1);
    assert.equal(all.netR, 1);
  });
  it("no losses yet: profit factor is null, not infinite", () => {
    assert.equal(lifetimeStats([{ outcome: "win", r_multiple: 2 }]).profitFactor, null);
  });
});

describe("scoring a recorded setup (the engine's stop/target rule)", () => {
  const T = Date.parse("2026-11-20T10:15:00Z") / 1000;
  const bar = (t: number, o: number, h: number, l: number, c: number) => ({ time: t, open: o, high: h, low: l, close: c });
  const long = { side: "long" as const, triggered_at: new Date(T * 1000).toISOString(), stop_loss: 4060, take_profit: 4090, reward_to_risk: 2.5 };
  const short = { ...long, side: "short" as const, stop_loss: 4090, take_profit: 4060 };

  it("ignores the trigger bar, wins on the first target touch", () => {
    const bars = [bar(T - 900, 4070, 4095, 4055, 4072), bar(T, 4072, 4080, 4065, 4078), bar(T + 900, 4078, 4091, 4075, 4089)];
    assert.deepEqual(replayOutcome(long, bars), { outcome: "win", resolved_at: new Date((T + 900) * 1000).toISOString(), r_multiple: 2.5 });
  });
  it("a bar touching both counts as the stop", () => {
    const bars = [bar(T - 900, 4070, 4071, 4069, 4070), bar(T, 4070, 4095, 4055, 4070)];
    assert.equal(replayOutcome(long, bars)?.outcome, "loss");
    assert.equal(replayOutcome(short, bars)?.outcome, "loss");
  });
  it("short setups are scored on the mirror side", () => {
    const bars = [bar(T - 900, 4070, 4071, 4069, 4070), bar(T, 4070, 4072, 4059, 4061)];
    assert.equal(replayOutcome(short, bars)?.outcome, "win");
  });
  it("no touch yet: open; bars not reaching back to the trigger: no verdict", () => {
    assert.equal(replayOutcome(long, [bar(T - 900, 4070, 4071, 4069, 4070), bar(T, 4070, 4075, 4066, 4072)])?.outcome, "open");
    assert.equal(replayOutcome(long, [bar(T + 900, 4070, 4095, 4055, 4070)]), null);
  });
});

describe("8-timeframe alignment", () => {
  // A steady uptrend on every chart (oldest first).
  const trend = (period: number, n = 120) =>
    Array.from({ length: n }, (_, i) => {
      const c = 4000 + i * 2 + (i % 3);
      return { time: 1_700_000_000 + i * period - ((1_700_000_000 + i * period) % period), open: c - 1, high: c + 2, low: c - 2, close: c };
    });
  const periods = { "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1H": 3600, "4H": 14400, "1D": 86400, "1W": 604800 } as const;

  it("reads every chart at the trigger time and counts the aligned ones", () => {
    const bars = Object.fromEntries(TFS.map((tf) => [tf, trend(periods[tf])]));
    const at = (bars["1W"].at(-1)!.time + 604800) * 1000 + 1;
    const ctx = alignmentContext(bars);
    const up = alignmentAt(ctx, "long", at);
    assert.equal(up.length, 8);
    assert.ok(up.every((b) => b.data && b.direction === "up" && b.aligned));
    assert.equal(alignmentSummary(up).label, "8/8 Timeframes Aligned");
    assert.equal(alignmentSummary(alignmentAt(ctx, "short", at)).label, "0/8 Timeframes Aligned");
  });

  it("a chart without data counts as not aligned, and the total stays 8", () => {
    const bars = { "1H": trend(3600), "4H": trend(14400) };
    const at = (bars["4H"].at(-1)!.time + 14400) * 1000;
    const out = alignmentAt(alignmentContext(bars), "long", at);
    assert.equal(out.filter((b) => !b.data).length, 6);
    assert.equal(alignmentSummary(out).label, "2/8 Timeframes Aligned");
  });

  it("uses only bars closed by the trigger time (later bars can't change it)", () => {
    const base = trend(3600);
    const at = (base[80].time + 3600) * 1000; // bar 80 has just closed
    const before = alignmentAt(alignmentContext({ "1H": base.slice(0, 81) }), "long", at)[4];
    const withFuture = alignmentAt(alignmentContext({ "1H": base }), "long", at)[4];
    assert.deepEqual(withFuture, before);
  });
});

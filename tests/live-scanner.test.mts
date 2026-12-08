// On-demand 8-chart scanner (lib/signal/live/scanner.ts): synthetic candle fixtures only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateCandles } from "../lib/candles.ts";
import type { Candle } from "../lib/types.ts";
import { evaluateLiveSetups } from "../lib/signal/live/engine.ts";
import { SetupLock } from "../lib/signal/live/lock.ts";
import { scanSetups, toScanPreview, type ScanResult } from "../lib/signal/live/scanner.ts";
import { bullishPullback, chop, flip, H } from "./fixtures/live-fixtures.mts";

function scan(h1: Candle[], nowSec: number, spread = 0.3, spot?: number) {
  const bars = { "1H": h1, "4H": aggregateCandles(h1, 4), "1D": aggregateCandles(h1, 24) };
  const now = new Date(nowSec * 1000);
  const state = new SetupLock().apply(evaluateLiveSetups({ bars, now, spread }));
  return { state, r: scanSetups({ bars, now, spread, state, spot }) };
}

/** The pullback fixture stopped one bar before its trigger: closed bars only, nothing forming. */
function beforeTrigger(): { h1: Candle[]; now: number } {
  const f = bullishPullback();
  const h1 = f.h1.slice(0, -2);
  return { h1, now: h1[h1.length - 1].time + H + 60 };
}

function assertLevels(r: ScanResult) {
  const [e, sl, tp] = [r.entry!, r.stopLoss!, r.takeProfit!];
  assert.ok(Number.isFinite(e) && Number.isFinite(sl) && Number.isFinite(tp), JSON.stringify(r));
  if (r.direction === "BUY") assert.ok(sl < e && e < tp);
  else assert.ok(tp < e && e < sl);
  assert.ok(r.rewardToRisk! >= 2);
  assert.ok(Math.abs(tp - e) / Math.abs(e - sl) >= 2 - 1e-9, "R:R >= 2 on the rounded levels");
  assert.ok(r.invalidationLevel !== null);
}

describe("scanner: ENTER_NOW", () => {
  it("returns the engine's locked 1H BUY with its exact levels", () => {
    const f = bullishPullback();
    const { state, r } = scan(f.h1, f.now);
    const locked = state.setups.find((s) => s.tf === "1H")!;
    assert.equal(r.status, "ENTER_NOW", r.reasoning.join(" | "));
    assert.equal(r.timeframe, "1H");
    assert.equal(r.direction, "BUY");
    assert.equal(r.setupType, "trend-pullback");
    assert.equal(r.setupId, locked.id);
    assert.deepEqual([r.entry, r.stopLoss, r.takeProfit, r.invalidationLevel], [locked.entry, locked.stopLoss, locked.takeProfit, locked.invalidationLevel]);
    assert.equal(r.setupScore, locked.confidence);
    assertLevels(r);
    assert.equal(r.whenToEnter?.kind, "triggered");
    assert.equal(r.perTimeframe.length, 8);
    assert.equal(r.perTimeframe.find((x) => x.tf === "1H")?.state, "ENTER_NOW");
  });

  it("the mirrored series gives a SELL", () => {
    const f = bullishPullback();
    const { r } = scan(flip(f.h1), f.now);
    assert.equal(r.status, "ENTER_NOW");
    assert.equal(r.direction, "SELL");
    assertLevels(r);
    assert.equal(r.whenToEnter?.side, "below");
  });

  it("a locked setup whose price already ran (R:R from here < 2) is not ENTER_NOW", () => {
    const f = bullishPullback();
    const { state } = scan(f.h1, f.now);
    const s = state.setups.find((x) => x.tf === "1H")!;
    const nearTarget = s.takeProfit! - 0.2 * (s.takeProfit! - s.entry!);
    const { r } = scan(f.h1, f.now, 0.3, nearTarget);
    assert.notEqual(r.status, "ENTER_NOW");
    const row = r.perTimeframe.find((x) => x.tf === "1H")!;
    assert.equal(row.kind, "late");
    assert.match(row.reason, /too late/);
  });

  it("is deterministic and does not repaint across repeated scans", () => {
    const f = bullishPullback();
    const a = scan(f.h1, f.now).r;
    const b = scan(f.h1, f.now + 600).r; // ten minutes later, same closed bars
    assert.deepEqual([a.entry, a.stopLoss, a.takeProfit, a.setupId], [b.entry, b.stopLoss, b.takeProfit, b.setupId]);
  });
});

describe("scanner: UPCOMING_SETUP", () => {
  it("a tested pullback one bar before its trigger is UPCOMING with a projected RR >= 2 plan", () => {
    const { h1, now } = beforeTrigger();
    const { state, r } = scan(h1, now);
    assert.equal(state.setups.find((s) => s.tf === "1H")?.direction, "WAIT");
    assert.equal(r.status, "UPCOMING_SETUP", r.reasoning.join(" | "));
    assert.equal(r.timeframe, "1H");
    assert.equal(r.direction, "BUY");
    assert.equal(r.setupId, null, "nothing is locked before the trigger close");
    assertLevels(r);
    const last = h1[h1.length - 1];
    assert.ok(r.triggerPrice! >= last.close, "trigger is a close above the current price");
    assert.ok(r.entryZone && r.entryZone.low <= r.entryZone.high);
    assert.equal(r.whenToEnter?.side, "above");
    assert.equal(r.whenToEnter?.tf, "1H");
    assert.match(r.whenToEnter!.text, /closes above/);
    assert.equal(r.whenToEnter?.closeBy, new Date((last.time + 2 * H) * 1000).toISOString());
  });

  it("the mirrored series gives an upcoming SELL that needs a close below", () => {
    const { h1, now } = beforeTrigger();
    const { r } = scan(flip(h1), now);
    assert.equal(r.status, "UPCOMING_SETUP");
    assert.equal(r.direction, "SELL");
    assertLevels(r);
    assert.equal(r.whenToEnter?.side, "below");
    assert.ok(r.triggerPrice! <= flip(h1).at(-1)!.close);
  });
});

describe("scanner: NO_TRADE", () => {
  it("sideways chop (bias ADX < 20 / EMAs mixed) never produces a trade", () => {
    const h1 = chop();
    const now = h1[h1.length - 1].time + H + 60;
    const { r } = scan(h1, now);
    assert.equal(r.status, "NO_TRADE");
    assert.equal(r.noTradeKind, "chop");
    assert.match(r.noTradeReason!, /Sideways \/ choppy/);
    assert.deepEqual([r.entry, r.stopLoss, r.takeProfit, r.triggerPrice, r.whenToEnter], [null, null, null, null, null]);
    assert.ok(r.watchLevels.some((w) => w.tf === "1H" && w.edge === "high"));
    assert.ok(r.watchLevels.some((w) => w.tf === "1H" && w.edge === "low"));
  });

  it("a blown-out spread blocks both the engine and the scanner", () => {
    const { h1, now } = beforeTrigger();
    const { r } = scan(h1, now, 6);
    assert.equal(r.status, "NO_TRADE");
    assert.equal(r.perTimeframe.find((x) => x.tf === "1H")?.kind, "spread");
  });

  it("a setup that was just stopped out cools off for 4 hours: no new projection on that chart", () => {
    const f = bullishPullback();
    const locked = scan(f.h1, f.now).state.setups.find((s) => s.tf === "1H")!;
    const stopped = f.h1.map((c) => ({ ...c }));
    stopped[stopped.length - 1].low = locked.stopLoss! - 0.5; // the forming bar trades through the locked stop
    const { r } = scan(stopped, f.now);
    const row = r.perTimeframe.find((x) => x.tf === "1H")!;
    assert.equal(row.state, "NO_TRADE");
    assert.equal(row.kind, "cooldown", row.reason);
    assert.match(row.reason, /cooling off 4h/);
    assert.notEqual(r.status, "ENTER_NOW");
  });

  it("no candles at all: NO_TRADE, data unavailable", () => {
    const now = new Date();
    const state = evaluateLiveSetups({ bars: {}, now, spread: 0.3 });
    const r = scanSetups({ bars: {}, now, spread: 0.3, state });
    assert.equal(r.status, "NO_TRADE");
    assert.equal(r.noTradeKind, "data");
    assert.equal(r.perTimeframe.length, 8);
  });
});

describe("scanner: Free preview", () => {
  it("carries no price of any kind", () => {
    for (const { h1, now } of [bullishPullback(), beforeTrigger()]) {
      const p = toScanPreview(scan(h1, now).r);
      const json = JSON.stringify(p);
      for (const k of ["entry", "stopLoss", "takeProfit", "rewardToRisk", "invalidationLevel", "triggerPrice", "entryZone", "whenToEnter", "watchLevels", "reasoning"]) {
        assert.ok(!(k in p), k);
      }
      assert.doesNotMatch(json, /\d{3,}\.\d/, "no price-like number");
      assert.ok(p.status !== "NO_TRADE" && p.direction === "BUY");
    }
  });
});

// GET /api/track-record end to end against an in-memory database: Free responses physically omit a
// running setup's levels, closed setups are revealed, the history window applies to the list only,
// and the lifetime statistics include every setup for every tier.
// Run: npm test
import assert from "node:assert/strict";
import { register } from "node:module";
import { before, describe, it } from "node:test";
import type { TrackRecordResponse } from "../lib/market-api.ts";

register("./stubs/supabase-hook.mjs", import.meta.url);

type Db = { setup_signals: Record<string, unknown>[]; users: Map<string, Record<string, unknown>> };
const db: Db = ((globalThis as { __fakeDb?: Db }).__fakeDb ??= { setup_signals: [], users: new Map() });

const now = Date.now();
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const row = (id: string, minutesAgo: number, over: Record<string, unknown> = {}) => ({
  id,
  side: "long",
  pattern: "high2-ema",
  tf: "15m",
  direction_tf: "1H",
  triggered_at: ago(minutesAgo),
  entry: "4071.37",
  stop_loss: "4063.12",
  take_profit: "4093.88",
  reward_to_risk: "2.73",
  spread: "0.300",
  price_basis: "MT5:XAUUSD",
  breakdown: [{ tf: "1H", data: true, direction: "up", aligned: true, strong: true, adx: 30, adxRising: true, diLeader: "plus", emaSide: "above", reason: "ADX 30 rising" }],
  outcome: "open",
  resolved_at: null,
  r_multiple: null,
  recorded_at: ago(minutesAgo),
  ...over,
});

let GET: (request: Request) => Promise<Response>;
const call = async (token?: string, query = "") => {
  const res = await GET(new Request(`http://local/api/track-record${query}`, { headers: token ? { Authorization: `Bearer tok:${token}` } : {} }));
  assert.equal(res.status, 200);
  const text = await res.text();
  return { text, body: JSON.parse(text) as TrackRecordResponse };
};

before(async () => {
  db.setup_signals.push(
    // Running and 10 minutes old: Free must not see its prices.
    row("15m:high2-ema:long:fresh", 10, { entry: "4111.11", stop_loss: "4102.22", take_profit: "4133.33", reward_to_risk: "2.50" }),
    // Running and 60 minutes old: past the delay.
    row("30m:flag:short:older", 60, { side: "short", pattern: "flag", tf: "30m", direction_tf: "4H", entry: "4050.00", stop_loss: "4058.00", take_profit: "4030.00", reward_to_risk: "2.50" }),
    // Closed win, 3 hours ago.
    row("1H:perfect-order:long:win", 180, { outcome: "win", resolved_at: ago(90), r_multiple: "2.730" }),
    // Closed loss 3 minutes after triggering: revealed at once.
    row("5m:spike-high1:long:quickloss", 8, { pattern: "spike-high1", tf: "5m", outcome: "loss", resolved_at: ago(5), r_multiple: "-1.000" }),
    // A loss 30 days ago: outside Free's list, inside everyone's statistics.
    row("4H:false-breakout:short:old", 30 * 1440, { side: "short", pattern: "false-breakout", tf: "4H", direction_tf: "1D", entry: "3900.00", stop_loss: "3910.00", take_profit: "3870.00", reward_to_risk: "3.00", outcome: "loss", resolved_at: ago(30 * 1440 - 60), r_multiple: "-1.000" }),
  );
  db.users.set("free-user", { id: "free-user", email: "free@example.com", email_confirmed_at: ago(9999), app_metadata: { plan: "free" } });
  db.users.set("premium-user", { id: "premium-user", email: "paid@example.com", email_confirmed_at: ago(9999), app_metadata: { plan: "premium" } });
  ({ GET } = await import("../app/api/track-record/route.ts"));
});

describe("GET /api/track-record", () => {
  it("signed out is Free: the running setup under 45 minutes has no prices in the payload at all", async () => {
    const { body, text } = await call();
    assert.equal(body.tier, "free");
    const fresh = body.signals.find((s) => s.id === "15m:high2-ema:long:fresh")!;
    assert.deepEqual([fresh.entry, fresh.sl, fresh.tp, fresh.rr, fresh.timeframeBreakdown], [null, null, null, null, null]);
    assert.equal(fresh.locked, true);
    assert.equal(fresh.statusLabel, "Delayed (Free Tier) — Unlocks after close / 45m");
    for (const v of ["4111.11", "4102.22", "4133.33"]) assert.ok(!text.includes(v), `${v} leaked into the Free response`);
    assert.ok(!text.includes("ADX 30"), "timeframe breakdown text leaked");
  });

  it("Free sees closed and past-the-delay setups with their exact levels and verified result", async () => {
    const { body } = await call("free-user");
    assert.equal(body.tier, "free");
    const loss = body.signals.find((s) => s.id === "5m:spike-high1:long:quickloss")!;
    assert.deepEqual([loss.entry, loss.sl, loss.tp, loss.rr, loss.outcome, loss.resultR], [4071.37, 4063.12, 4093.88, 2.73, "LOSS", -1]);
    const older = body.signals.find((s) => s.id === "30m:flag:short:older")!;
    assert.equal(older.locked, false);
    assert.equal(older.direction, "SELL");
    assert.equal(older.entry, 4050);
    const win = body.signals.find((s) => s.id === "1H:perfect-order:long:win")!;
    assert.equal(win.outcome, "WIN");
    assert.equal(win.resultR, 2.73);
  });

  it("Free's list stops at 7 days, but the statistics count every setup, losses included", async () => {
    const { body } = await call();
    assert.ok(!body.signals.some((s) => s.id === "4H:false-breakout:short:old"));
    assert.equal(body.stats.totalSetups, 5);
    assert.equal(body.stats.wins, 1);
    assert.equal(body.stats.losses, 2);
    assert.equal(body.stats.open, 2);
    assert.equal(body.stats.netR, 0.73);
  });

  it("Premium gets everything at once: levels, the breakdown and the whole archive; the same statistics", async () => {
    const { body: premium } = await call("premium-user");
    const { body: free } = await call();
    assert.equal(premium.tier, "premium");
    const fresh = premium.signals.find((s) => s.id === "15m:high2-ema:long:fresh")!;
    assert.deepEqual([fresh.entry, fresh.sl, fresh.tp, fresh.rr], [4111.11, 4102.22, 4133.33, 2.5]);
    assert.equal(fresh.timeframeBreakdown?.length, 1);
    assert.ok(premium.signals.some((s) => s.id === "4H:false-breakout:short:old"));
    assert.deepEqual(premium.stats, free.stats);
  });

  it("pages through the archive with a cursor, without skipping or repeating", async () => {
    const first = (await call("premium-user", "?limit=2")).body;
    assert.equal(first.signals.length, 2);
    assert.ok(first.nextBefore);
    const second = (await call("premium-user", `?limit=2&before=${encodeURIComponent(first.nextBefore!)}`)).body;
    const third = (await call("premium-user", `?limit=2&before=${encodeURIComponent(second.nextBefore!)}`)).body;
    const ids = [...first.signals, ...second.signals, ...third.signals].map((s) => s.id);
    assert.equal(new Set(ids).size, 5);
    assert.equal(third.nextBefore, null);
  });
});

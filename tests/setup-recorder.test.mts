// The setup recorder against fake MT5 candles and an in-memory database: it records exactly the
// engine's own triggers (running and already closed, so quick losses can't slip through), with the
// levels as published, scores them with the engine's stop/target rule, never rewrites a recorded
// setup, and does nothing on a bridge outage.
// Run: npm test
import assert from "node:assert/strict";
import { register } from "node:module";
import { before, describe, it } from "node:test";
import type { Candle } from "../lib/types.ts";

register("./stubs/supabase-hook.mjs", import.meta.url);

type Row = Record<string, unknown> & { id: string; outcome: string };
const db = ((globalThis as { __fakeDb?: { setup_signals: Row[]; users: Map<string, unknown> } }).__fakeDb ??= { setup_signals: [], users: new Map() });
const mt5 = ((globalThis as { __fakeMt5?: { bars: Record<string, Candle[]>; down: boolean } }).__fakeMt5 ??= { bars: {}, down: false });

const NOW = new Date("2026-12-01T15:07:00Z");
const NOW_SEC = NOW.getTime() / 1000;

/** Seeded random walk with trending regimes, 1-minute bars, ending at NOW. */
function minuteBars(seed: number, days: number): Candle[] {
  let s = seed;
  const rand = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const g = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
  const end = Math.floor(NOW_SEC / 60) * 60;
  const out: Candle[] = [];
  let p = 4000;
  let drift = 0.06;
  for (let t = end - days * 86400; t <= end; t += 60) {
    if (rand() < 0.002) drift = (rand() - 0.45) * 0.25; // regime change
    const o = p;
    p += drift + g() * 0.35;
    out.push({ time: t, open: o, high: Math.max(o, p) + Math.abs(g()) * 0.15, low: Math.min(o, p) - Math.abs(g()) * 0.15, close: p });
  }
  return out;
}

function bucket(bars: Candle[], seconds: number, align = (t: number) => Math.floor(t / seconds) * seconds): Candle[] {
  const out: Candle[] = [];
  for (const c of bars) {
    const t = align(c.time);
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
    } else out.push({ ...c, time: t });
  }
  return out;
}

function dailyBars(seed: number, days: number): Candle[] {
  let s = seed;
  const rand = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const end = Math.floor(NOW_SEC / 86400) * 86400;
  const out: Candle[] = [];
  let p = 3000;
  for (let i = days; i >= 0; i--) {
    const o = p;
    p += 3 + (rand() - 0.5) * 20;
    out.push({ time: end - i * 86400, open: o, high: Math.max(o, p) + 4, low: Math.min(o, p) - 4, close: p });
  }
  return out;
}

const monday = (t: number) => t - (((Math.floor(t / 86400) + 3) % 7) * 86400);

let maybeRecordSetups: typeof import("../lib/server/setup-recorder.ts").maybeRecordSetups;
let scanTimeframe: typeof import("../lib/signal/setups/engine.ts").scanTimeframe;
let DIRECTION_TIMEFRAME: typeof import("../lib/signal/setups/engine.ts").DIRECTION_TIMEFRAME;
let replayOutcome: typeof import("../lib/track/setup-track.ts").replayOutcome;
let TRACK_RECORD_START: string;

const TRADING = ["1m", "5m", "15m", "30m", "1H", "4H", "1D"] as const;

function expectedIds(): Set<string> {
  const ids = new Set<string>();
  for (const tf of TRADING) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const { candidates } = scanTimeframe(tf, mt5.bars[tf], dirTf, mt5.bars[dirTf], Math.floor(NOW_SEC), 0.3);
    for (const c of candidates) if (Date.parse(c.setup.triggeredAt) >= Date.parse(TRACK_RECORD_START)) ids.add(c.setup.id);
  }
  return ids;
}

before(async () => {
  const m1 = minuteBars(14, 10);
  const d1 = dailyBars(18, 500);
  mt5.bars = {
    "1m": m1.slice(-1500),
    "5m": bucket(m1, 300),
    "15m": bucket(m1, 900),
    "30m": bucket(m1, 1800),
    "1H": bucket(m1, 3600),
    "4H": bucket(m1, 14400),
    "1D": d1,
    "1W": bucket(d1, 604800, monday),
  };
  ({ maybeRecordSetups } = await import("../lib/server/setup-recorder.ts"));
  ({ scanTimeframe, DIRECTION_TIMEFRAME } = await import("../lib/signal/setups/engine.ts"));
  ({ replayOutcome, TRACK_RECORD_START } = await import("../lib/track/setup-track.ts"));
});

describe("setup recorder", () => {
  it("records exactly the engine's triggers since the start, open and closed alike", async () => {
    const want = expectedIds();
    assert.ok(want.size > 0, "the synthetic market should produce at least one setup");
    const res = await maybeRecordSetups(NOW, { force: true });
    assert.equal(res.status, "recorded", JSON.stringify(res));
    const got = new Set(db.setup_signals.map((r) => r.id));
    assert.deepEqual([...got].sort(), [...want].sort());
    assert.equal(res.inserted, want.size);
    const closed = db.setup_signals.filter((r) => r.outcome !== "open").length;
    console.log(`  recorded ${want.size} setups (${closed} already closed, ${want.size - closed} running)`);
  });

  it("stores the published levels (cent-rounded), R:R ≥ 2, the 8-chart alignment, and a consistent result", () => {
    for (const r of db.setup_signals) {
      const long = r.side === "long";
      const [entry, sl, tp, rr] = [r.entry, r.stop_loss, r.take_profit, r.reward_to_risk] as number[];
      assert.ok(long ? sl < entry && tp > entry : sl > entry && tp < entry, `${r.id} levels on the wrong side`);
      assert.ok(rr >= 2, `${r.id} R:R ${rr}`);
      for (const v of [entry, sl, tp]) assert.equal(Math.round(v * 100) / 100, v);
      assert.equal((r.breakdown as unknown[]).length, 8);
      const replay = replayOutcome(r as never, mt5.bars[r.tf as string]);
      assert.equal(r.outcome, replay!.outcome, `${r.id}: stored ${r.outcome}, replay ${replay!.outcome}`);
      if (r.outcome === "win") assert.equal(r.r_multiple, Math.round(rr * 1000) / 1000);
      if (r.outcome === "loss") assert.equal(r.r_multiple, -1);
      if (r.outcome === "open") assert.ok(r.resolved_at === null && r.r_multiple === null);
    }
  });

  it("a second run inserts nothing and changes nothing recorded", async () => {
    const before = JSON.stringify(db.setup_signals);
    const res = await maybeRecordSetups(NOW, { force: true });
    assert.equal(res.status, "recorded");
    assert.equal(res.inserted, 0);
    assert.equal(JSON.stringify(db.setup_signals), before);
  });

  it("a bridge outage records and scores nothing", async () => {
    const before = JSON.stringify(db.setup_signals);
    mt5.down = true;
    const res = await maybeRecordSetups(NOW, { force: true });
    mt5.down = false;
    assert.equal(res.status, "no-mt5");
    assert.equal(JSON.stringify(db.setup_signals), before);
  });

  it("closes an open setup once a later bar touches its stop or target, and never touches a closed one", async () => {
    const open = db.setup_signals.find((r) => r.outcome === "open");
    if (!open) return; // every synthetic setup already closed: nothing to resolve
    const closedBefore = JSON.stringify(db.setup_signals.filter((r) => r.outcome !== "open"));
    // A bar on the setup's chart that runs through its stop.
    const bars = mt5.bars[open.tf as string];
    const last = bars[bars.length - 1];
    const stop = open.stop_loss as number;
    const period = bars.length > 1 ? last.time - bars[bars.length - 2].time : 60;
    bars.push({ time: last.time + period, open: last.close, high: Math.max(last.close, stop) + 1, low: Math.min(last.close, stop) - 1, close: stop });
    const res = await maybeRecordSetups(new Date(NOW.getTime() + period * 1000), { force: true });
    assert.equal(res.status, "recorded");
    const after = db.setup_signals.find((r) => r.id === open.id)!;
    assert.equal(after.outcome, "loss");
    assert.equal(after.r_multiple, -1);
    assert.equal(JSON.stringify(db.setup_signals.filter((r) => r.outcome !== "open" && r.id !== open.id)), closedBefore);
  });
});

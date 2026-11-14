// /api/signal's Free payload (lib/signal/redact.ts toPreview): no running setup's levels, no pending
// zone, no per-timeframe gate readings, no live R:R inside a range checklist. Premium keeps them.
// Run: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateSignal } from "../lib/signal/engine.ts";
import { toFullResponse, toPreview } from "../lib/signal/redact.ts";
import type { FullSignal } from "../lib/market-api.ts";
import type { SetupState } from "../lib/signal/setups/types.ts";
import type { Candle } from "../lib/types.ts";

const NOW = new Date("2026-12-01T15:07:00Z");

function bars(period: number, n: number, start = 4000, step = 0.8): Candle[] {
  const end = Math.floor(NOW.getTime() / 1000 / period) * period;
  return Array.from({ length: n }, (_, i) => {
    const c = start + i * step + Math.sin(i / 3) * 4;
    return { time: end - (n - 1 - i) * period, open: c - 1, high: c + 3, low: c - 3, close: c };
  });
}

const quote = (v: number, ch: number) => ({ ticker: "X", name: "X", value: v, previousClose: v - ch, change: ch, changePct: (ch / (v - ch)) * 100, asOf: NOW.toISOString() });

const engine = generateSignal({
  mode: "day",
  hourly: bars(3600, 24 * 7),
  m30: bars(1800, 200),
  daily: bars(86400, 260, 3500, 2),
  macro: { indicators: { dxy: quote(100, -0.3), us10y: quote(4.5, -0.02) }, errors: {} } as never,
  now: NOW,
  shift: 0,
  candlesAsOf: NOW.toISOString(),
});

const LEVELS = { entry: 4123.45, stopLoss: 4111.11, takeProfit: 4160.66, rewardToRisk: 3.02 };
const setups: SetupState = {
  status: "active",
  setup: { id: "1H:flag:long:1764597600", side: "long", tf: "1H", directionTf: "4H", pattern: "flag", triggeredAt: "2026-12-01T15:00:00.000Z", levels: LEVELS },
  active: [
    { id: "1H:flag:long:1764597600", side: "long", tf: "1H", directionTf: "4H", pattern: "flag", triggeredAt: "2026-12-01T15:00:00.000Z", levels: LEVELS },
  ],
  pending: [
    {
      id: "30m:high2-ema:short:1764604800",
      side: "short",
      tf: "30m",
      directionTf: "4H",
      pattern: "high2-ema",
      closesAt: "2026-12-01T15:30:00.000Z",
      entryZone: { from: 4133.21, to: 4131.07, toOpen: false },
      levels: { entry: 4133.21, stopLoss: 4141.99, takeProfit: 4110.03, rewardToRisk: 2.64 },
    },
  ],
  allModes: {
    active: [
      {
        id: "15m:range-bounce:long:1764600000",
        side: "long",
        tf: "15m",
        directionTf: "1H",
        pattern: "range-bounce",
        triggeredAt: "2026-12-01T14:45:00.000Z",
        levels: { entry: 4099.87, stopLoss: 4093.21, takeProfit: 4119.79, rewardToRisk: 2.99 },
        confidence: { score: 74, parts: [{ key: "room", points: 20, max: 20, value: 2.99 }, { key: "touches", points: 15, max: 20, value: 3 }] },
      },
    ],
    pending: [],
    gates: [{ tf: "1H", directionTf: "4H", adx: 31.7, adxRising: true, trend: "up", tradeAdx: 26.4, data: true, range: { support: 4088.88, resistance: 4144.44, supportTouches: 3, resistanceTouches: 2, widthAtr: 2.1 } }],
  },
  closed: [{ id: "5m:flag:long:1764590000", outcome: "stop" }],
  gates: [{ tf: "1H", directionTf: "4H", adx: 31.7, adxRising: true, trend: "up", tradeAdx: 26.4, data: true }],
  spread: 0.3,
};

const full: FullSignal = { ...engine, setups, dataSource: "mt5" };

describe("toPreview (Free)", () => {
  const preview = toPreview(full);
  const json = JSON.stringify(preview);

  it("keeps the call, pattern and timing of every setup", () => {
    assert.equal(preview.access, "preview");
    assert.equal(preview.setups.setup?.pattern, "flag");
    assert.equal(preview.setups.active?.[0].id, "1H:flag:long:1764597600");
    assert.equal(preview.setups.pending[0].closesAt, "2026-12-01T15:30:00.000Z");
    assert.deepEqual(preview.setups.closed, setups.closed);
  });

  it("contains no setup level, zone or range price anywhere in the payload", () => {
    for (const v of ["4123.45", "4111.11", "4160.66", "4133.21", "4131.07", "4141.99", "4110.03", "4099.87", "4093.21", "4119.79", "4088.88", "4144.44"]) {
      assert.ok(!json.includes(v), `${v} leaked into the Free signal`);
    }
    assert.ok(!("levels" in (preview.setups.setup ?? {})));
    assert.ok(!("entryZone" in preview.setups.pending[0]));
  });

  it("withholds the per-timeframe gate readings and the live R:R in the range checklist", () => {
    assert.deepEqual(preview.setups.gates, []);
    assert.deepEqual(preview.setups.allModes?.gates, []);
    assert.equal(preview.setups.gatesLocked, true);
    assert.ok(!json.includes("31.7") && !json.includes("26.4"), "gate ADX readings leaked");
    const conf = preview.setups.allModes?.active[0].confidence;
    assert.equal(conf?.score, 74);
    assert.ok(!conf?.parts.some((p) => p.key === "room"));
    assert.ok(!json.includes("2.99") && !json.includes("3.02") && !json.includes("2.64"), "a live R:R leaked");
  });

  it("Premium keeps every level and gate", () => {
    const p = toFullResponse(full);
    assert.deepEqual(p.setups.setup?.levels, LEVELS);
    assert.equal(p.setups.gates[0].adx, 31.7);
  });
});

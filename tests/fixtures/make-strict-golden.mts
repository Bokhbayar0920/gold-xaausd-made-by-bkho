// Writes tests/fixtures/strict-golden.json: the Strict Trend engine's own output (scanTimeframe and
// evaluateSetups) on fixed synthetic markets, taken BEFORE the multi-strategy layer was added.
// The regression test (tests/multi-regression.test.mts) requires the same output forever after.
import { writeFileSync } from "node:fs";
import { DIRECTION_TIMEFRAME, TRADE_TIMEFRAMES, evaluateSetups, scanTimeframe } from "../../lib/signal/setups/engine.ts";
import { syntheticMarket } from "./market.mts";

export const GOLDEN_SEEDS = [11, 23, 37, 41, 59];
export const GOLDEN_END = Date.parse("2026-12-02T15:07:00Z") / 1000;

export function strictSnapshot() {
  const out: Record<string, unknown> = {};
  for (const seed of GOLDEN_SEEDS) {
    const bars = syntheticMarket(seed, GOLDEN_END);
    const scans: Record<string, unknown> = {};
    for (const tf of [...new Set(Object.values(TRADE_TIMEFRAMES).flat())]) {
      const dirTf = DIRECTION_TIMEFRAME[tf]!;
      const r = scanTimeframe(tf, bars[tf]!, dirTf, bars[dirTf]!, GOLDEN_END, 0.3);
      scans[tf] = { gate: r.gate, closed: r.closed, candidates: r.candidates.map((c) => ({ id: c.setup.id, index: c.index, doneAt: c.doneAt === Infinity ? null : c.doneAt, outcome: c.outcome, levels: c.setup.levels })) };
    }
    const modes = Object.fromEntries((["scalp", "day", "swing"] as const).map((mode) => [mode, evaluateSetups({ mode, bars, now: new Date(GOLDEN_END * 1000), spread: 0.3 })]));
    out[seed] = { scans, modes };
  }
  return out;
}

if (process.argv[1]?.endsWith("make-strict-golden.mts")) {
  const snap = strictSnapshot();
  writeFileSync(new URL("./strict-golden.json", import.meta.url), JSON.stringify(snap));
  const n = Object.values(snap).reduce((s: number, v: any) => s + Object.values(v.scans).reduce((a: number, x: any) => a + x.candidates.length, 0), 0);
  console.log("golden written; strict candidates across seeds:", n);
}

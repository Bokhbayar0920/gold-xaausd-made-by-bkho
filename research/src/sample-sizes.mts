// Phase 01: HOW MANY distinct setups does the unchanged engine produce on the whole available history?
// Counts only (per pattern, side and year). No outcome, no win rate, no profit: this answers "is there enough data for a
// statistical test in Phase 02?", not "does it work?". Offline and read-only; writes research/reports/sample-sizes.json.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/sample-sizes.mts [spread]
import { mkdirSync, writeFileSync } from "node:fs";
import type { ChartTimeframe } from "../../lib/candles.ts";
import { DIRECTION_TIMEFRAME, SETUP_RULES } from "../../lib/signal/setups/engine.ts";
import { scan, type Cand, type Kind } from "./audits.mts";
import { loadSeries, sliceAt } from "./feed.mts";

const REPORTS = new URL("../reports/", import.meta.url);
const SPREAD = Number(process.argv[2] ?? SETUP_RULES.spread);
const TFS: ChartTimeframe[] = ["1H", "30m", "15m", "5m", "1m"];

const result: Record<string, unknown> = { spreadUsd: SPREAD, note: "Counts of distinct setups; no outcomes. First poll of each bar after the production warm-up." };
const dirSeries = new Map<ChartTimeframe, ReturnType<typeof loadSeries>>();

for (const kind of ["trend", "range"] as Kind[]) {
  for (const tf of TFS) {
    const trade = loadSeries(tf);
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    if (!dirSeries.has(dirTf)) dirSeries.set(dirTf, loadSeries(dirTf));
    const dir = dirSeries.get(dirTf)!;
    const seen = new Map<string, Cand>();
    const t0 = Date.now();
    const start = 250; // enough closed bars for the longest indicator (SMA 200) plus the engines' own minimum start
    for (let k = start; k < trade.candles.length; k++) {
      const now = trade.candles[k].time + 1;
      const a = sliceAt(trade, now);
      const d = sliceAt(dir, now);
      if (a.bars.length < 200 || d.bars.length < 60) continue;
      for (const c of scan(kind, tf, a.bars, d.bars, now, SPREAD).cands) if (!seen.has(c.id)) seen.set(c.id, c);
    }
    const byPattern: Record<string, number> = {};
    const byYear: Record<string, number> = {};
    for (const c of seen.values()) {
      byPattern[`${c.pattern}:${c.side}`] = (byPattern[`${c.pattern}:${c.side}`] ?? 0) + 1;
      const y = String(new Date(c.barTime * 1000).getUTCFullYear());
      byYear[y] = (byYear[y] ?? 0) + 1;
    }
    result[`${kind}:${tf}`] = {
      polls: trade.candles.length - start,
      firstUtc: new Date(trade.candles[start].time * 1000).toISOString(),
      lastUtc: new Date(trade.candles.at(-1)!.time * 1000).toISOString(),
      distinctSetups: seen.size,
      byPatternAndSide: Object.fromEntries(Object.entries(byPattern).sort()),
      byYear: Object.fromEntries(Object.entries(byYear).sort()),
    };
    console.log(`${kind} ${tf}: ${seen.size} setups (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    mkdirSync(REPORTS, { recursive: true });
    writeFileSync(new URL("sample-sizes.json", REPORTS), JSON.stringify(result, null, 2));
  }
}
console.log("done");

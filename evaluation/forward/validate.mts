// Regression check (not part of the frozen ledger): the forward replay must reproduce the development simulator
// (book-strategies/common.mts) trade for trade on development bars (<= the OOS cut; the reserve is never read).
import { TIMEFRAME_SECONDS } from "../../lib/candles.ts";
import { loadSeries } from "../../research/src/feed.mts";
import { ctxs, cut, CHARTS, perfectOrderBookExit, runOne } from "../book-strategies/common.mts";
import { STRATEGIES } from "../book-strategies/strategies.mts";
import { replay as devLive } from "../live-rules/replay.mts";
import { biasOf, replayLive } from "./live.mts";
import { replay, SPREAD, TRACKS, type Bars } from "./rules.mts";

let bad = 0;
for (const tf of CHARTS) {
  const s = loadSeries(tf);
  const keep = s.candles.map((c, i) => ({ c, i })).filter(({ c }) => c.time + TIMEFRAME_SECONDS[tf] <= cut);
  const data: Bars = { tf, bars: keep.map((k) => k.c), spreadUsd: keep.map((k) => s.spreadUsd[k.i]), fetchedAt: cut };
  const slice = (t: typeof tf): Bars => {
    const x = loadSeries(t);
    const k = x.candles.map((c, i) => ({ c, i })).filter(({ c }) => c.time + TIMEFRAME_SECONDS[t] <= cut);
    return { tf: t, bars: k.map((q) => q.c), spreadUsd: k.map((q) => x.spreadUsd[q.i]), fetchedAt: cut };
  };
  for (const tr of TRACKS) {
    if (tr.kind === "live") {
      const htf = slice(biasOf(tf));
      const day = slice("1D");
      const mineL = replayLive(tr, { tf, bars: data, htf, day }, 0).filter((t) => t.status === "closed");
      const refL = devLive({ id: tr.id, dayBuffer: 0.2, cooldown: true, detectors: null, minAdx: 20, needStructure: false, bracketOnly: tr.id === "LIVEB" }, { tf, bars: loadSeries(tf).candles, htfBars: loadSeries(biasOf(tf)).candles, dayBars: loadSeries("1D").candles, spread: SPREAD, endEpoch: cut });
      const a = mineL.reduce((q, t) => q + t.r!, 0);
      const b = refL.reduce((q, t) => q + t.r, 0);
      const sameL = mineL.length === refL.length && Math.abs(a - b) < 1e-6 && mineL.every((t, k) => t.entryTime === refL[k].time);
      if (!sameL) bad++;
      console.log(`${tr.id.padEnd(5)} ${tf} forward n=${mineL.length} sumR=${a.toFixed(3)} | development n=${refL.length} sumR=${b.toFixed(3)} ${sameL ? "IDENTICAL" : "DIFFERENT"}`);
      continue;
    }
    const mine = replay(tr, data, 0).filter((t) => t.status === "closed");
    const ref = tr.exit === "book" ? perfectOrderBookExit(ctxs[tf], SPREAD) : runOne(ctxs[tf], STRATEGIES.find((x) => x.id === tr.base)!.detect, SPREAD);
    const sumA = mine.reduce((a, t) => a + t.r!, 0);
    const sumB = ref.reduce((a, t) => a + t.r, 0);
    const same = mine.length === ref.length && Math.abs(sumA - sumB) < 1e-6 && mine.every((t, k) => t.entryTime === ref[k].time);
    if (!same) bad++;
    console.log(`${tr.id.padEnd(4)} ${tf} forward n=${mine.length} sumR=${sumA.toFixed(3)} | development n=${ref.length} sumR=${sumB.toFixed(3)} ${same ? "IDENTICAL" : "DIFFERENT"}`);
  }
}
console.log(bad === 0 ? "ALL IDENTICAL" : `${bad} DIFFERENCES`);
process.exit(bad === 0 ? 0 : 1);

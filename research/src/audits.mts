// Phase 01 implementation audits. Each function CALLS the production setup engines unchanged (scanTimeframe,
// scanRangeTimeframe) on data shaped like the live feed, and MEASURES a property. Nothing here changes a rule, a
// parameter or a filter, and nothing here is a performance result: the numbers describe the code, not an edge.
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import { DIRECTION_TIMEFRAME, SETUP_RULES, scanTimeframe } from "../../lib/signal/setups/engine.ts";
import { scanRangeTimeframe } from "../../lib/signal/setups/range-engine.ts";
import type { Candle } from "../../lib/types.ts";
import { MAX_SPREAD, PRODUCTION_BARS, lastAtOrBefore, sliceAt, type Series } from "./feed.mts";

export type Kind = "trend" | "range";

/** One setup as the dashboard would show it, reduced to what the audits compare. */
export interface Cand {
  id: string;
  side: "long" | "short";
  pattern: string;
  /** Open time (UTC s) of the trigger bar: the last part of the id. */
  barTime: number;
  entry: number;
  stop: number;
  target: number;
  outcome: "target" | "stop" | null;
}

export interface Scan {
  cands: Cand[];
  /** Bar times (UTC s) of the first and last bar the scan was allowed to trigger on. */
  fromTime: number;
  lastClosedTime: number;
  closed: number;
}

/** The production scan for one chart, through the exported engine function of the chosen strategy. */
export function scan(kind: Kind, tf: ChartTimeframe, bars: Candle[], dirBars: Candle[], nowSec: number, spread: number): Scan {
  const dirTf = DIRECTION_TIMEFRAME[tf]!;
  const r = kind === "trend" ? scanTimeframe(tf, bars, dirTf, dirBars, nowSec, spread) : scanRangeTimeframe(tf, bars, dirTf, dirBars, nowSec, spread);
  const first = kind === "trend" ? 30 : 61; // the engines' own minimum starts (engine.ts, range-engine.ts)
  const from = Math.max(first, r.closed - SETUP_RULES.lookbackBars);
  return {
    closed: r.closed,
    fromTime: bars[Math.min(from, bars.length - 1)]?.time ?? 0,
    lastClosedTime: bars[Math.max(0, r.closed - 1)]?.time ?? 0,
    cands: r.candidates.map((c) => ({
      id: c.setup.id,
      side: c.setup.side,
      pattern: c.setup.pattern,
      barTime: Number(c.setup.id.split(":").at(-1)),
      entry: c.setup.levels.entry,
      stop: c.setup.levels.stopLoss,
      target: c.setup.levels.takeProfit,
      outcome: c.outcome,
    })),
  };
}

const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const levelsEqual = (a: Cand, b: Cand) => a.side === b.side && a.pattern === b.pattern && same(a.entry, b.entry) && same(a.stop, b.stop) && same(a.target, b.target);

/** Mulberry32: a small seeded PRNG, so every audit run samples the same instants. */
export function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Instants (UTC s) spread evenly at random over a series, leaving the production warm-up before the first one. */
export function sampleInstants(s: Series, n: number, seed: number, horizonBars = 200): number[] {
  const rnd = prng(seed);
  const period = TIMEFRAME_SECONDS[s.tf];
  const lo = Math.min(s.candles.length - horizonBars - 2, PRODUCTION_BARS[s.tf] + 50);
  const hi = s.candles.length - horizonBars - 2;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const idx = lo + Math.floor(rnd() * (hi - lo));
    out.push(s.candles[idx].time + Math.floor(rnd() * period));
  }
  return out.sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Look-ahead bias: does anything AFTER `now` change what the engine reports AT `now`?
// ---------------------------------------------------------------------------------------------------------------

/**
 * Run the engine twice at the same instant: once on the live-shaped slice (nothing after `now`), once with the next
 * `horizonBars` real bars of the trade and direction charts appended (the forming bar given its true OHLC). A rule that
 * peeks forward would report different setups. Outcomes are allowed to differ (they are tracked into the future by
 * design); ids, sides, patterns and every level must be identical.
 */
export function lookaheadAudit(kind: Kind, trade: Series, dir: Series, instants: number[], spread: number, horizonBars = 200, scanFn: typeof scan = scan) {
  const tf = trade.tf;
  let compared = 0;
  let setups = 0;
  let differing = 0;
  const examples: unknown[] = [];
  for (const now of instants) {
    const a = sliceAt(trade, now);
    const d = sliceAt(dir, now);
    if (a.bars.length < 200 || d.bars.length < 60) continue;
    const live = scanFn(kind, tf, a.bars, d.bars, now, spread);
    const futureTrade = trade.candles.slice(a.last + 1 - a.bars.length, a.last + 1 + horizonBars);
    const futureDir = dir.candles.slice(d.last + 1 - d.bars.length, d.last + 1 + horizonBars);
    const peek = scanFn(kind, tf, futureTrade, futureDir, now, spread);
    compared++;
    setups += live.cands.length;
    const byId = new Map(peek.cands.map((c) => [c.id, c]));
    const bad: string[] = [];
    if (live.closed !== peek.closed) bad.push(`closed ${live.closed} != ${peek.closed}`);
    for (const c of live.cands) {
      const p = byId.get(c.id);
      if (!p) bad.push(`${c.id} missing with future`);
      else if (!levelsEqual(c, p)) bad.push(`${c.id} levels differ`);
      byId.delete(c.id);
    }
    for (const id of byId.keys()) bad.push(`${id} appears only with future bars`);
    if (bad.length) {
      differing++;
      if (examples.length < 5) examples.push({ now: new Date(now * 1000).toISOString(), problems: bad.slice(0, 4) });
    }
  }
  return { kind, tf, instantsCompared: compared, setupsSeen: setups, instantsWithDifferences: differing, examples };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Repainting: step through time one bar at a time and watch what a user polling the dashboard would see.
// ---------------------------------------------------------------------------------------------------------------

export interface Poll {
  fromTime: number;
  lastClosedTime: number;
  cands: Map<string, Cand>;
}

/** The spread a live poll would price with (lib/server/mt5.ts liveSpread): the tick's, unless missing or absurd. */
export const liveSpread = (spreadUsd: number, fallback = SETUP_RULES.spread) => (Number.isFinite(spreadUsd) && spreadUsd > 0 && spreadUsd <= MAX_SPREAD ? spreadUsd : fallback);

/**
 * Poll the engine right after every bar of `trade` opens, over bars [from, to). `spreadFor(k)` gives the spread the poll
 * prices with. The first poll after a trigger bar closes is the earliest moment a live user could see that setup.
 */
export function replay(kind: Kind, trade: Series, dir: Series, from: number, to: number, spreadFor: (k: number) => number): Poll[] {
  const polls: Poll[] = [];
  for (let k = from; k < to; k++) {
    const now = trade.candles[k].time + 1;
    const a = sliceAt(trade, now);
    const d = sliceAt(dir, now);
    if (a.bars.length < 200 || d.bars.length < 60) continue;
    const r = scan(kind, trade.tf, a.bars, d.bars, now, spreadFor(k));
    polls.push({ fromTime: r.fromTime, lastClosedTime: r.lastClosedTime, cands: new Map(r.cands.map((c) => [c.id, c])) });
  }
  return polls;
}

export interface RepaintStats {
  kind: Kind;
  tf: ChartTimeframe;
  polls: number;
  distinctSetups: number;
  /** Seen on every poll in its window: stable. */
  stable: number;
  /** Absent from at least one poll where its trigger bar was inside the scan window. */
  flickered: number;
  /** First shown later than the first poll after its trigger bar closed (it appeared with delay). */
  appearedLate: number;
  /** Shown and later dropped while its trigger bar was still inside the window (it disappeared). */
  vanishedEarly: number;
  /** Same id, different entry / stop / target on different polls. */
  levelsChanged: number;
  /** Polls in which the setup was absent although it should have been in the window, summed. */
  missingPollsTotal: number;
  /** For setups that appeared late: how many bars after their trigger bar closed they were first shown (median / max). */
  lateByBars: { median: number | null; max: number | null; over20Bars: number };
  /** For setups whose levels moved between polls: the largest move of entry / stop / target (USD), median and max over those setups. */
  levelDriftUsd: { setups: number; median: number | null; max: number | null };
  examples: unknown[];
}

/** Compare every setup's observed polls with the polls on which it was inside the scan window. */
export function repaintStats(kind: Kind, tf: ChartTimeframe, polls: Poll[]): RepaintStats {
  const seen = new Map<string, { barTime: number; first: Cand; polls: number[]; changed: boolean; drift: number }>();
  polls.forEach((p, n) => {
    for (const [id, c] of p.cands) {
      const e = seen.get(id);
      if (!e) seen.set(id, { barTime: c.barTime, first: c, polls: [n], changed: false, drift: 0 });
      else {
        e.polls.push(n);
        if (!levelsEqual(e.first, c)) e.changed = true;
        e.drift = Math.max(e.drift, Math.abs(c.entry - e.first.entry), Math.abs(c.stop - e.first.stop), Math.abs(c.target - e.first.target));
      }
    }
  });
  let stable = 0;
  let flickered = 0;
  let late = 0;
  let early = 0;
  let changed = 0;
  let missingTotal = 0;
  const delays: number[] = [];
  const drifts: number[] = [];
  const examples: unknown[] = [];
  for (const [id, e] of seen) {
    if (e.changed) drifts.push(e.drift);
    // polls on which its trigger bar was inside [fromTime, lastClosedTime]
    const expected: number[] = [];
    polls.forEach((p, n) => {
      if (e.barTime >= p.fromTime && e.barTime <= p.lastClosedTime) expected.push(n);
    });
    const have = new Set(e.polls);
    const missing = expected.filter((n) => !have.has(n));
    if (e.changed) changed++;
    if (missing.length === 0) stable++;
    else {
      flickered++;
      missingTotal += missing.length;
      if (e.polls[0] > expected[0]) {
        late++;
        delays.push(e.polls[0] - expected[0]);
      }
      if (e.polls[e.polls.length - 1] < expected[expected.length - 1]) early++;
      if (examples.length < 5) examples.push({ id, expectedPolls: expected.length, missingPolls: missing.length, firstSeenPollAfterTrigger: e.polls[0] - expected[0] });
    }
  }
  const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
  const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
  return {
    kind,
    tf,
    polls: polls.length,
    distinctSetups: seen.size,
    stable,
    flickered,
    appearedLate: late,
    vanishedEarly: early,
    levelsChanged: changed,
    missingPollsTotal: missingTotal,
    lateByBars: { median: med(delays), max: delays.length ? Math.max(...delays) : null, over20Bars: delays.filter((d) => d > SETUP_RULES.verdictMaxAgeBars).length },
    levelDriftUsd: { setups: drifts.length, median: r2(med(drifts)), max: r2(drifts.length ? Math.max(...drifts) : null) },
    examples,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Spread sensitivity: how much of the setup list is decided by the spread of the moment?
// ---------------------------------------------------------------------------------------------------------------

export function spreadSensitivity(kind: Kind, trade: Series, dir: Series, instants: number[], spreads: number[], base: number) {
  const out = spreads.map((s) => ({ spread: s, setups: 0, onlyHere: 0, onlyInBase: 0, entryShiftUsd: [] as number[] }));
  let baseTotal = 0;
  for (const now of instants) {
    const a = sliceAt(trade, now);
    const d = sliceAt(dir, now);
    if (a.bars.length < 200 || d.bars.length < 60) continue;
    const b = scan(kind, trade.tf, a.bars, d.bars, now, base);
    baseTotal += b.cands.length;
    const baseIds = new Map(b.cands.map((c) => [c.id, c]));
    for (const row of out) {
      const r = scan(kind, trade.tf, a.bars, d.bars, now, row.spread);
      row.setups += r.cands.length;
      const ids = new Map(r.cands.map((c) => [c.id, c]));
      for (const [id, c] of ids) {
        const bc = baseIds.get(id);
        if (!bc) row.onlyHere++;
        else row.entryShiftUsd.push(Math.abs(c.entry - bc.entry));
      }
      for (const id of baseIds.keys()) if (!ids.has(id)) row.onlyInBase++;
    }
  }
  return {
    kind,
    tf: trade.tf,
    baseSpread: base,
    baseSetups: baseTotal,
    rows: out.map((r) => ({
      spread: r.spread,
      setups: r.setups,
      setupsOnlyAtThisSpread: r.onlyHere,
      setupsLostVersusBase: r.onlyInBase,
      medianEntryShiftUsd: r.entryShiftUsd.length ? [...r.entryShiftUsd].sort((x, y) => x - y)[r.entryShiftUsd.length >> 1] : null,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Transaction-cost accounting: is the way the engine tracks stop / target / fill right for BOTH sides?
// ---------------------------------------------------------------------------------------------------------------

/** Every distinct setup seen over a set of polls (first-seen levels), with the trigger bar's index in the series. */
export function uniqueSetups(polls: Poll[], trade: Series): (Cand & { i: number })[] {
  const index = new Map<number, number>();
  trade.candles.forEach((c, k) => index.set(c.time, k));
  const out = new Map<string, Cand & { i: number }>();
  for (const p of polls) for (const [id, c] of p.cands) if (!out.has(id) && index.has(c.barTime)) out.set(id, { ...c, i: index.get(c.barTime)! });
  return [...out.values()];
}

export type Fill = "target" | "stop" | null;

/** The engine's own rule (engine.ts scanTimeframe): bid highs and lows against the displayed levels, stop wins a tie. */
export function engineOutcome(side: "long" | "short", c: Cand, bars: Candle[], i: number, horizon: number): Fill {
  for (let k = i + 1; k < Math.min(bars.length, i + 1 + horizon); k++) {
    if (side === "long") {
      if (bars[k].low <= c.stop) return "stop";
      if (bars[k].high >= c.target) return "target";
    } else {
      if (bars[k].high >= c.stop) return "stop";
      if (bars[k].low <= c.target) return "target";
    }
  }
  return null;
}

/**
 * Execution as a broker does it, on BID bars with a constant spread s: a long sells at the bid (stop and target trigger on
 * the bid); a short sells at the bid and BUYS BACK at the ask = bid + s, so its stop triggers when bid + s >= stop and its
 * target when bid + s <= target. Entry is the bid at the trigger close for a short, the ask for a long. Stop wins a tie.
 */
export function strictOutcome(side: "long" | "short", c: Cand, bars: Candle[], i: number, s: number, horizon: number): Fill {
  for (let k = i + 1; k < Math.min(bars.length, i + 1 + horizon); k++) {
    if (side === "long") {
      if (bars[k].low <= c.stop) return "stop";
      if (bars[k].high >= c.target) return "target";
    } else {
      if (bars[k].high + s >= c.stop) return "stop";
      if (bars[k].low + s <= c.target) return "target";
    }
  }
  return null;
}

export function costAccounting(setups: (Cand & { i: number })[], trade: Series, spread: number, horizon = 400) {
  const bars = trade.candles;
  const rows = (["long", "short"] as const).map((side) => {
    const set = setups.filter((c) => c.side === side);
    let flips = 0;
    let engineResolved = 0;
    const kinds: Record<string, number> = {};
    const diffs: number[] = [];
    for (const c of set) {
      const e = engineOutcome(side, c, bars, c.i, horizon);
      const x = strictOutcome(side, c, bars, c.i, spread, horizon);
      if (e) engineResolved++;
      if (e !== x) {
        flips++;
        const key = `${e ?? "open"}->${x ?? "open"}`;
        kinds[key] = (kinds[key] ?? 0) + 1;
      }
      // Result in units of the displayed risk, under each accounting. Long: in at the displayed ask, out at the stop or target.
      // Short: the engine shows (and counts) an entry of close - spread; a broker fills a short at the bid, i.e. the trigger close.
      const risk = Math.abs(c.entry - c.stop);
      const realEntry = side === "long" ? c.entry : bars[c.i].close;
      const r = (fill: Fill, entry: number) => (fill === null ? null : ((side === "long" ? 1 : -1) * ((fill === "stop" ? c.stop : c.target) - entry)) / risk);
      const re = r(e, c.entry);
      const rx = r(x, realEntry);
      if (re !== null && rx !== null) diffs.push(rx - re);
    }
    const mean = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null;
    return { side, setups: set.length, resolvedByEngine: engineResolved, outcomeChangedUnderStrictExecution: flips, changeKinds: kinds, pairedForRDifference: diffs.length, meanRDifferenceStrictMinusEngine: mean === null ? null : Math.round(mean * 1000) / 1000 };
  });
  return { assumedSpreadUsd: spread, horizonBars: horizon, rows };
}

/**
 * The engine fills at the trigger bar's close (+spread). A live order is sent after that bar closes, so it fills near the
 * NEXT bar's open. How far apart are the two, and how often would the real fill already break the engine's own rules
 * (risk share of spread above 15%, reward below 2R)?
 */
export function fillAssumption(setups: (Cand & { i: number })[], trade: Series, spread: number) {
  const bars = trade.candles;
  const period = TIMEFRAME_SECONDS[trade.tf];
  const adverse: number[] = [];
  const adverseR: number[] = [];
  let broke = 0;
  let n = 0;
  let beforeClosure = 0;
  const closureGapsUsd: number[] = [];
  const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : null);
  const r2 = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);
  for (const c of setups) {
    const next = bars[c.i + 1];
    if (!next) continue;
    const gap = c.side === "long" ? next.open - bars[c.i].close : bars[c.i].close - next.open; // > 0 = worse for the trade
    // The trigger bar's close is the last print before the market shuts (weekend, daily break): the "next bar" is hours or days away.
    if (next.time - bars[c.i].time > period) {
      beforeClosure++;
      closureGapsUsd.push(gap);
      continue;
    }
    const risk = Math.abs(c.entry - c.stop);
    n++;
    adverse.push(gap);
    adverseR.push(gap / risk);
    const entry = c.side === "long" ? c.entry + gap : c.entry - gap;
    const newRisk = Math.abs(entry - c.stop);
    const reward = Math.abs(c.target - entry);
    const sideOk = c.side === "long" ? entry < c.target && entry > c.stop : entry > c.target && entry < c.stop;
    if (!sideOk || spread > SETUP_RULES.maxSpreadRiskShare * newRisk || reward / newRisk < SETUP_RULES.minRewardToRisk) broke++;
  }
  return {
    setupsWithAdjacentNextBar: n,
    adverseGapUsd: { median: r2(q(adverse, 0.5)), p90: r2(q(adverse, 0.9)), p99: r2(q(adverse, 0.99)) },
    adverseGapInRisk: { median: r2(q(adverseR, 0.5)), p90: r2(q(adverseR, 0.9)), p99: r2(q(adverseR, 0.99)) },
    shareWhereNextOpenFillBreaksEngineRules: n ? Math.round((broke / n) * 1000) / 1000 : null,
    setupsTriggeredOnLastBarBeforeAClosure: beforeClosure,
    closureGapUsd: { median: r2(q(closureGapsUsd, 0.5)), max: r2(closureGapsUsd.length ? Math.max(...closureGapsUsd) : null) },
  };
}

/**
 * The production bridge subtracts ONE offset (the one learned from the newest tick) from every bar it returns
 * (mt5_bridge/main.py:288-290). That is exact for bars after the last clock change and one hour off for older bars.
 * Replaying every poll hour of the last `years` years: how often does the scan window / the whole fetched window
 * contain bars the bridge would stamp an hour wrong, and how big a share of them?
 */
export function bridgeOffsetExposure(s: Series, years = 3, scanBars = SETUP_RULES.lookbackBars) {
  const n = s.candles.length;
  const fetched = PRODUCTION_BARS[s.tf];
  const since = s.candles[n - 1].time - years * 365 * 86400;
  let polls = 0;
  let scanWindowAffected = 0;
  let fetchedWindowAffected = 0;
  let sumShareFetched = 0;
  // Sampling every 4th bar keeps this cheap; the shares are insensitive to it.
  for (let k = n - 1; k >= fetched && s.candles[k].time >= since; k -= 4) {
    const now = s.offsetHours[k];
    let badScan = 0;
    let badFetched = 0;
    for (let j = k; j > k - fetched; j--) {
      if (s.offsetHours[j] !== now) {
        badFetched++;
        if (j > k - scanBars) badScan++;
      }
    }
    polls++;
    if (badScan > 0) scanWindowAffected++;
    if (badFetched > 0) fetchedWindowAffected++;
    sumShareFetched += badFetched / fetched;
  }
  const pct = (x: number) => Math.round((x / polls) * 1000) / 10;
  return {
    tf: s.tf,
    years,
    polls,
    pctPollsWhereScanWindowHasMisstampedBars: pct(scanWindowAffected),
    pctPollsWhereFetchedWindowHasMisstampedBars: pct(fetchedWindowAffected),
    meanShareOfFetchedBarsMisstampedPct: Math.round((sumShareFetched / polls) * 1000) / 10,
  };
}

export { lastAtOrBefore };

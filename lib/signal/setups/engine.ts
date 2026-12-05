/**
 * The setup engine: real-time pattern recognition from Murphy and Lien
 * (plus Davey's and Donnelly's rules on testing and risk), with "set and forget" rules. Pure: candles in, one answer out.
 *
 * For each trading chart of the mode (scalp: 1m/5m/15m; day: 15m/30m/1H):
 *   1. Every closed bar in the lookback is checked against each detector
 *      (detectors.ts), longs on the bars and shorts on their mirror image.
 *      The forming bar never triggers: entries happen on bar closes only.
 *   2. Gates at the trigger bar, so a sideways market never qualifies (numbers in SETUP_RULES):
 *        - the higher "direction" chart (1m→15m, 5m→1H, 15m→1H, 30m→4H,
 *          1H→4H, 4H→1D, 1D→1W): ADX(14) above 25 and rising over 3 bars,
 *          with +DI over -DI for a long (-DI over +DI for a short) and its
 *          close on that side of its own 20 EMA;
 *        - the trading chart's own ADX(14) above 22;
 *        - the trigger close at most 2 ATR from the trading chart's 20 EMA;
 *        - no trigger within 30 min before to 15 min after a high-impact
 *          release (scalp and day charts), nor 00:00-07:00 UTC (scalp charts).
 *   3. Fixed levels: entry = trigger close plus the spread; stop = the
 *      pattern's structure minus (spread + 0.1 ATR); target = the book's
 *      target. Reward must be at least twice the risk, spread included.
 *   4. Every bar after the trigger is checked against the stop and target.
 *      A setup is active until one of them is touched (both in one bar
 *      counts as the stop). While a pattern's setup is active, the same
 *      pattern on the same side doesn't trigger again.
 *   5. Of the active setups, the one on the highest timeframe wins (then the
 *      most recent). No active setup: "wait".
 *   6. Pending setups: the bar forming now is closed, hypothetically, at every
 *      price within 3 ATR of the market, and steps 1-3 run on each. The closes
 *      that would trigger a setup (all gates passing, reward >= 2x risk) are its
 *      entry zone. Same detectors, gates and levels as a real trigger, so a
 *      close inside the zone produces exactly that setup, with the same id.
 *
 * Levels come out in the candles' own terms (COMEX futures) plus `shift`,
 * the dashboard's futures-to-spot gap.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import type { TradingMode } from "../modes";
import { DETECTORS, type Ctx } from "./detectors";
import { dmi, ema, mirror, sma, type Dmi } from "./ta";
import { releaseWindowAt } from "../calendar";
import type { ActiveSetup, PendingSetup, SetupGate, SetupPattern, SetupSide, SetupState } from "./types";

export const SETUP_RULES = {
  /** Shared ADX line (the Active / Range engine's "trending against" test uses it). */
  minAdx: 20,
  /** Strict Trend: the trading chart's ADX(14) must be above this. */
  minTradeAdx: 22,
  /** Strict Trend: the direction chart's ADX(14) must be above this (and rising, DI aligned). */
  minDirectionAdx: 25,
  /** Strict Trend: the trigger close may be at most this many ATR from the trading chart's 20 EMA. */
  maxEmaStretchAtr: 2,
  /** Every setup: the spread may be at most this share of the risk (entry to stop). */
  maxSpreadRiskShare: 0.15,
  /** Scalp and day charts: no trigger from this many minutes before a high-impact release ... */
  newsBeforeMin: 30,
  /** ... to this many minutes after it (CPI, FOMC, nonfarm payrolls; lib/signal/calendar.ts). */
  newsAfterMin: 15,
  /** Scalp charts: no trigger closing in this UTC hour range [from, to) (the thin Asian session). */
  asianSessionUtc: [0, 7] as const,
  /**
   * The dashboard verdict shows only a setup that triggered within this many closed bars of its own
   * chart: an older one that is still running (neither stop nor target touched) stays in Active trades
   * but no longer holds the verdict, so it can't hide a fresh signal.
   */
  verdictMaxAgeBars: 20,
  adxRiseBars: 3,
  minRewardToRisk: 2,
  /** Retail XAUUSD spread, dollars (0.2-0.4 is typical). Inside every entry and ratio. */
  spread: 0.3,
  bufferAtr: 0.1,
  /** Closed bars searched for triggers on each trading chart. */
  lookbackBars: 150,
  /** Pending setups: hypothetical closes searched within this many ATR of the market, in steps of `pendingStepAtr`. */
  pendingRangeAtr: 3,
  pendingStepAtr: 0.1,
  /** At most this many pending setups are reported. */
  maxPending: 6,
} as const;

export const TRADE_TIMEFRAMES: Record<TradingMode, ChartTimeframe[]> = {
  scalp: ["1m", "5m", "15m"],
  day: ["15m", "30m", "1H"],
};

export const DIRECTION_TIMEFRAME: Partial<Record<ChartTimeframe, ChartTimeframe>> = {
  "1m": "15m",
  "5m": "1H",
  "15m": "1H",
  "30m": "4H",
  "1H": "4H",
  "4H": "1D",
  "1D": "1W",
};

/** Every timeframe a mode needs: its trading charts and their direction charts. */
export function timeframesFor(mode: TradingMode): ChartTimeframe[] {
  const set = new Set<ChartTimeframe>();
  for (const tf of TRADE_TIMEFRAMES[mode]) {
    set.add(tf);
    set.add(DIRECTION_TIMEFRAME[tf]!);
  }
  return [...set];
}

const RANK: Record<ChartTimeframe, number> = { "1m": 0, "5m": 1, "15m": 2, "30m": 3, "1H": 4, "4H": 5, "1D": 6, "1W": 7 };
const round2 = (n: number) => Math.round(n * 100) / 100;
// A hair of tolerance so 123.4 stored as 123.40000000001 doesn't become 123.41.
const ceil2 = (n: number) => Math.ceil(n * 100 - 1e-6) / 100;
const floor2 = (n: number) => Math.floor(n * 100 + 1e-6) / 100;

/** `atr` can be passed in: it's the same for a series and its mirror image. */
function context(b: Candle[], atr: number[] = dmi(b).atr): Ctx {
  const closes = b.map((c) => c.close);
  return {
    atr,
    ema20: ema(closes, 20),
    sma10: sma(closes, 10),
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    sma100: sma(closes, 100),
    sma200: sma(closes, 200),
  };
}

/**
 * Step 3's levels for a detector hit at bar close `close` (side space: a short is a long on
 * the mirror image). Null when the stop isn't below the fill or reward is under 2x the risk.
 */
function priceSetup(raw: { stopAnchor: number; target: number | null }, close: number, atr: number, spread: number) {
  const fill = close + spread;
  const stop = raw.stopAnchor - (spread + SETUP_RULES.bufferAtr * atr);
  const risk = fill - stop;
  if (!(risk > 0)) return null;
  // The spread must stay a small cost of the trade: at most 15% of the risk.
  if (spread > SETUP_RULES.maxSpreadRiskShare * risk) return null;
  const target = raw.target ?? fill + 2 * risk + spread;
  const rr = (target - fill) / risk;
  return rr >= SETUP_RULES.minRewardToRisk ? { fill, stop, target, rr } : null;
}

interface Candidate {
  setup: ActiveSetup;
  /** Bar index of the trigger, and of the first bar that touched the stop or target (Infinity: still active). */
  index: number;
  doneAt: number;
  outcome: "target" | "stop" | null;
}

/** Charts the news guardrail covers (scalp and day trade), and the Asian-session one (scalp). */
const NEWS_TFS: ReadonlySet<ChartTimeframe> = new Set(["1m", "5m", "15m", "30m", "1H"]);
const SCALP_TFS: ReadonlySet<ChartTimeframe> = new Set(["1m", "5m", "15m"]);

/**
 * Time guardrails for a trigger closing at `closeSec` on `tf`: blocked within 30 min before to 15 min
 * after a high-impact release (scalp and day charts), and during 00:00-07:00 UTC (scalp charts).
 */
export function triggerTimeBlocked(tf: ChartTimeframe, closeSec: number): boolean {
  if (NEWS_TFS.has(tf) && releaseWindowAt(closeSec * 1000, SETUP_RULES.newsBeforeMin, SETUP_RULES.newsAfterMin)) return true;
  if (SCALP_TFS.has(tf)) {
    const h = new Date(closeSec * 1000).getUTCHours();
    if (h >= SETUP_RULES.asianSessionUtc[0] && h < SETUP_RULES.asianSessionUtc[1]) return true;
  }
  return false;
}

/** The trigger close is too far from the trading chart's 20 EMA (an exhausted move). */
const overextended = (close: number, ema20: number, atr: number) => !(Math.abs(close - ema20) <= SETUP_RULES.maxEmaStretchAtr * atr);

/** The direction chart's state at a moment: the last bar closed by then. */
function directionAt(dir: Candle[], d: Dmi, period: number, closeTime: number, dirEma20: number[] = ema(dir.map((c) => c.close), 20)) {
  let j = -1;
  for (let k = dir.length - 1; k >= 0; k--) {
    if (dir[k].time + period <= closeTime) {
      j = k;
      break;
    }
  }
  const adx = j >= 0 ? d.adx[j] : NaN;
  const before = j - SETUP_RULES.adxRiseBars >= 0 ? d.adx[j - SETUP_RULES.adxRiseBars] : NaN;
  const ok = adx > SETUP_RULES.minDirectionAdx && adx > before;
  const di: "up" | "down" = d.plusDi[j] > d.minusDi[j] ? "up" : "down";
  // The direction chart's close on the trade's side of its own 20 EMA.
  const emaOk = j >= 0 && (di === "up" ? dir[j].close > dirEma20[j] : dir[j].close < dirEma20[j]);
  const trend: "up" | "down" | "none" = !ok || !emaOk ? "none" : di;
  return { adx: Number.isFinite(adx) ? adx : null, rising: adx > before, trend };
}

/** One trading chart's triggers and gate. Exported for tests and replay tools. */
export function scanTimeframe(
  tf: ChartTimeframe,
  bars: Candle[],
  dirTf: ChartTimeframe,
  dirBars: Candle[],
  nowSec: number,
  spread: number,
): { candidates: Candidate[]; gate: SetupGate; closed: number } {
  const period = TIMEFRAME_SECONDS[tf];
  const dirPeriod = TIMEFRAME_SECONDS[dirTf];
  const dirDmi = dmi(dirBars);
  const dirEma20 = ema(dirBars.map((c) => c.close), 20);
  const tradeDmi = dmi(bars);
  // The last bar is still forming (and Yahoo's newest bar can be partial): never a trigger.
  let closed = bars.length - 1;
  while (closed > 0 && bars[closed - 1].time + period > nowSec) closed--;

  const now = directionAt(dirBars, dirDmi, dirPeriod, nowSec, dirEma20);
  const gate: SetupGate = {
    tf,
    directionTf: dirTf,
    adx: now.adx,
    adxRising: now.rising,
    trend: now.trend,
    tradeAdx: closed > 0 && Number.isFinite(tradeDmi.adx[closed - 1]) ? tradeDmi.adx[closed - 1] : null,
    data: true,
  };

  const candidates: Candidate[] = [];
  const from = Math.max(30, closed - SETUP_RULES.lookbackBars);
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const x = context(b);
    const busyUntil = new Map<string, number>(); // pattern -> bar index its active setup ended at
    for (let i = from; i < closed; i++) {
      if (!(tradeDmi.adx[i] > SETUP_RULES.minTradeAdx)) continue;
      const closeTime = b[i].time + period;
      if (triggerTimeBlocked(tf, closeTime)) continue; // news window / Asian session
      if (overextended(b[i].close, x.ema20[i], x.atr[i])) continue; // exhausted: too far from the 20 EMA
      const dir = directionAt(dirBars, dirDmi, dirPeriod, closeTime, dirEma20);
      if (dir.trend !== (side === "long" ? "up" : "down")) continue;

      for (const detect of DETECTORS) {
        const raw = detect(b, i, x);
        if (!raw) continue;
        if ((busyUntil.get(raw.pattern) ?? -1) >= i) continue; // one setup per pattern and side at a time

        const priced = priceSetup(raw, b[i].close, x.atr[i], spread);
        if (!priced) continue;
        const { fill, stop, target, rr } = priced;

        // Track it to the first bar that touches the stop or the target (the stop wins a tie).
        let doneAt = Infinity;
        let outcome: Candidate["outcome"] = null;
        for (let k = i + 1; k < b.length; k++) {
          if (b[k].low <= stop) {
            doneAt = k;
            outcome = "stop";
            break;
          }
          if (b[k].high >= target) {
            doneAt = k;
            outcome = "target";
            break;
          }
        }
        busyUntil.set(raw.pattern, doneAt);

        const real = (v: number) => (side === "long" ? v : -v);
        candidates.push({
          index: i,
          doneAt,
          outcome,
          setup: {
            id: `${tf}:${raw.pattern}:${side}:${bars[i].time}`,
            side,
            tf,
            directionTf: dirTf,
            pattern: raw.pattern,
            triggeredAt: new Date(closeTime * 1000).toISOString(),
            levels: { entry: real(fill), stopLoss: real(stop), takeProfit: real(target), rewardToRisk: rr },
          },
        });
      }
    }
  }
  return { candidates, gate, closed };
}

type Priced = NonNullable<ReturnType<typeof priceSetup>>;

/**
 * Step 6: setups that trigger if the forming bar of `tf` closes inside their entry zone.
 * `busy`: "side:pattern" pairs with an active setup on this chart (they can't trigger again).
 * Exported for tests and replay tools.
 */
export function pendingSetups(
  tf: ChartTimeframe,
  bars: Candle[],
  dirTf: ChartTimeframe,
  dirBars: Candle[],
  nowSec: number,
  spread: number,
  busy: Set<string>,
): PendingSetup[] {
  const period = TIMEFRAME_SECONDS[tf];
  let closed = bars.length;
  while (closed > 0 && bars[closed - 1].time + period > nowSec) closed--;
  if (closed < 30) return [];
  const prefix = bars.slice(0, closed);
  const last = prefix[closed - 1];
  const forming = bars[closed] as Candle | undefined;
  const time = forming?.time ?? last.time + period;
  // Nothing is forming (market closed, or the data stopped): no bar to wait for.
  if (time + period <= nowSec) return [];
  // The forming bar would close inside a news window or the Asian session: it can't trigger.
  if (triggerTimeBlocked(tf, time + period)) return [];

  // The direction chart doesn't change with this bar's close: a side against it can't trigger.
  const dir = directionAt(dirBars, dmi(dirBars), TIMEFRAME_SECONDS[dirTf], time + period);
  const sides = (["long", "short"] as SetupSide[]).filter((side) => dir.trend === (side === "long" ? "up" : "down"));
  if (sides.length === 0) return [];

  const unit = dmi(prefix).atr[closed - 1];
  if (!(unit > 0)) return [];
  const market = forming?.close ?? last.close;

  /** Every setup a close at `price` would trigger, per side (side-space levels). */
  const cache = new Map<number, Record<SetupSide, Map<SetupPattern, Priced>>>();
  const evaluate = (price: number) => {
    const hit = cache.get(price);
    if (hit) return hit;
    const open = forming?.open ?? last.close;
    const bar: Candle = {
      time,
      open,
      high: Math.max(open, price, forming?.high ?? -Infinity),
      low: Math.min(open, price, forming?.low ?? Infinity),
      close: price,
    };
    const series = [...prefix, bar];
    const i = series.length - 1;
    const d = dmi(series); // ADX and ATR are the same on the mirror image
    const out: Record<SetupSide, Map<SetupPattern, Priced>> = { long: new Map(), short: new Map() };
    if (d.adx[i] > SETUP_RULES.minTradeAdx) {
      for (const side of sides) {
        const b = side === "long" ? series : mirror(series);
        const x = context(b, d.atr);
        if (overextended(b[i].close, x.ema20[i], d.atr[i])) continue;
        for (const detect of DETECTORS) {
          const raw = detect(b, i, x);
          if (!raw || busy.has(`${side}:${raw.pattern}`) || out[side].has(raw.pattern)) continue;
          const priced = priceSetup(raw, b[i].close, d.atr[i], spread);
          if (priced) out[side].set(raw.pattern, priced);
        }
      }
    }
    cache.set(price, out);
    return out;
  };
  const fires = (price: number, side: SetupSide, pattern: SetupPattern) => evaluate(price)[side].has(pattern);
  /** The boundary between a firing and a non-firing close, to 1/1000 of the grid step. */
  const edge = (yes: number, no: number, side: SetupSide, pattern: SetupPattern) => {
    for (let k = 0; k < 10; k++) {
      const mid = (yes + no) / 2;
      if (fires(mid, side, pattern)) yes = mid;
      else no = mid;
    }
    return yes;
  };

  const steps = Math.round(SETUP_RULES.pendingRangeAtr / SETUP_RULES.pendingStepAtr);
  const grid = Array.from({ length: 2 * steps + 1 }, (_, k) => market + (k - steps) * SETUP_RULES.pendingStepAtr * unit);
  grid.forEach(evaluate);

  const found: PendingSetup[] = [];
  for (const side of sides) {
    const patterns = new Set<SetupPattern>();
    for (const p of grid) for (const pattern of evaluate(p)[side].keys()) patterns.add(pattern);
    for (const pattern of patterns) {
      // The run of firing grid closes nearest the market (usually the only one).
      const runs: [number, number][] = [];
      grid.forEach((p, k) => {
        if (!fires(p, side, pattern)) return;
        const run = runs[runs.length - 1];
        if (run && run[1] === k - 1) run[1] = k;
        else runs.push([k, k]);
      });
      const away = (r: [number, number]) => (r[0] <= steps && r[1] >= steps ? 0 : Math.min(Math.abs(r[0] - steps), Math.abs(r[1] - steps)));
      const [a, z] = runs.sort((r1, r2) => away(r1) - away(r2))[0];
      // In price order away from the market: up for a long, down for a short.
      const lowEdge = a === 0 ? grid[0] : edge(grid[a], grid[a - 1], side, pattern);
      const highEdge = z === grid.length - 1 ? grid[z] : edge(grid[z], grid[z + 1], side, pattern);
      const from = side === "long" ? lowEdge : highEdge;
      const to = side === "long" ? highEdge : lowEdge;
      const toOpen = side === "long" ? z === grid.length - 1 : a === 0;
      const lv = evaluate(from)[side].get(pattern)!;
      const real = (v: number) => (side === "long" ? v : -v);
      found.push({
        id: `${tf}:${pattern}:${side}:${time}`,
        side,
        tf,
        directionTf: dirTf,
        pattern,
        closesAt: new Date((time + period) * 1000).toISOString(),
        entryZone: { from, to, toOpen },
        levels: { entry: real(lv.fill), stopLoss: real(lv.stop), takeProfit: real(lv.target), rewardToRisk: lv.rr },
      });
    }
  }
  return found;
}

export interface SetupInput {
  mode: TradingMode;
  /** Candles per timeframe (futures terms), oldest first. Missing or empty = unavailable. */
  bars: Partial<Record<ChartTimeframe, Candle[]>>;
  now: Date;
  /** Futures-to-spot gap added to every level. */
  shift?: number;
  spread?: number;
}

export function evaluateSetups({ mode, bars, now, shift = 0, spread = SETUP_RULES.spread }: SetupInput): SetupState {
  const nowSec = Math.floor(now.getTime() / 1000);
  const gates: SetupGate[] = [];
  const all: Candidate[] = [];
  /** Candidates whose trigger is recent enough to hold the verdict (the last verdictMaxAgeBars closed bars). */
  const recent = new Set<Candidate>();
  const pending: PendingSetup[] = [];
  const marketPrice: Partial<Record<ChartTimeframe, number>> = {};

  for (const tf of TRADE_TIMEFRAMES[mode]) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const b = bars[tf];
    const d = bars[dirTf];
    if (!b?.length || !d?.length) {
      gates.push({ tf, directionTf: dirTf, adx: null, adxRising: false, trend: "none", tradeAdx: null, data: false });
      continue;
    }
    const { candidates, gate, closed: closedBars } = scanTimeframe(tf, b, dirTf, d, nowSec, spread);
    gates.push(gate);
    all.push(...candidates);
    // Bar `closedBars - 1` is the last closed one: a trigger within the last N closed bars has index >= closedBars - N.
    for (const c of candidates) if (c.index >= closedBars - SETUP_RULES.verdictMaxAgeBars) recent.add(c);
    const busy = new Set(candidates.filter((c) => c.outcome === null).map((c) => `${c.setup.side}:${c.setup.pattern}`));
    pending.push(...pendingSetups(tf, b, dirTf, d, nowSec, spread, busy));
    marketPrice[tf] = b[b.length - 1].close;
  }

  const shiftLevels = (l: ActiveSetup["levels"]): ActiveSetup["levels"] => ({
    entry: round2(l.entry + shift),
    stopLoss: round2(l.stopLoss + shift),
    takeProfit: round2(l.takeProfit + shift),
    rewardToRisk: Math.round(l.rewardToRisk * 100) / 100,
  });
  const shifted = (s: ActiveSetup): ActiveSetup => ({ ...s, levels: shiftLevels(s.levels) });

  const active = all
    .filter((c) => c.outcome === null)
    .sort((a, b) => RANK[b.setup.tf] - RANK[a.setup.tf] || Date.parse(b.setup.triggeredAt) - Date.parse(a.setup.triggeredAt));
  const closed = all
    .filter((c) => c.outcome !== null)
    .sort((a, b) => Date.parse(b.setup.triggeredAt) - Date.parse(a.setup.triggeredAt))
    .slice(0, 30)
    .map((c) => ({ id: c.setup.id, outcome: c.outcome! }));

  // The verdict: the best running setup that triggered recently (see verdictMaxAgeBars).
  const best = active.find((c) => recent.has(c));
  const nearness = (p: PendingSetup) => Math.abs(p.entryZone.from - (marketPrice[p.tf] ?? p.entryZone.from));
  return {
    status: best ? "active" : "wait",
    setup: best ? shifted(best.setup) : null,
    pending: pending
      .sort((a, b) => RANK[b.tf] - RANK[a.tf] || nearness(a) - nearness(b))
      .slice(0, SETUP_RULES.maxPending)
      .map((p) => ({
        ...p,
        // Rounded inward to the cent, so every price shown inside the zone really triggers.
        entryZone: {
          from: (p.side === "long" ? ceil2 : floor2)(p.entryZone.from + shift),
          to: (p.side === "long" ? floor2 : ceil2)(p.entryZone.to + shift),
          toOpen: p.entryZone.toOpen,
        },
        levels: shiftLevels(p.levels),
      })),
    closed,
    gates,
    spread,
  };
}

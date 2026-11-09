/**
 * The setup engine: real-time pattern recognition from Murphy, Lien, Brooks
 * and Bulkowski, with "set and forget" rules. Pure: candles in, one answer out.
 *
 * For each trading chart of the mode (scalp: 1m/5m/15m; day: 15m/30m/1H;
 * swing: 4H/1D):
 *   1. Every closed bar in the lookback is checked against each detector
 *      (detectors.ts), longs on the bars and shorts on their mirror image.
 *      The forming bar never triggers: entries happen on bar closes only.
 *   2. Gates at the trigger bar, so a sideways market never qualifies:
 *        - the higher "direction" chart (1m→15m, 5m→1H, 15m→1H, 30m→4H,
 *          1H→4H, 4H→1D, 1D→1W): ADX(14) above 20 and rising over 3 bars,
 *          with +DI over -DI for a long (-DI over +DI for a short);
 *        - the trading chart's own ADX(14) above 20.
 *   3. Fixed levels: entry = trigger close plus the spread; stop = the
 *      pattern's structure minus (spread + 0.1 ATR); target = the book's
 *      target. Reward must be at least twice the risk, spread included.
 *   4. Every bar after the trigger is checked against the stop and target.
 *      A setup is active until one of them is touched (both in one bar
 *      counts as the stop). While a pattern's setup is active, the same
 *      pattern on the same side doesn't trigger again.
 *   5. Of the active setups, the one on the highest timeframe wins (then the
 *      most recent). No active setup: "wait".
 *
 * Levels come out in the candles' own terms (COMEX futures) plus `shift`,
 * the dashboard's futures-to-spot gap.
 */
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../candles";
import type { Candle } from "../../types";
import type { TradingMode } from "../modes";
import { DETECTORS, type Ctx } from "./detectors";
import { dmi, ema, mirror, sma, type Dmi } from "./ta";
import type { ActiveSetup, SetupGate, SetupSide, SetupState } from "./types";

export const SETUP_RULES = {
  minAdx: 20,
  adxRiseBars: 3,
  minRewardToRisk: 2,
  /** Retail XAUUSD spread, dollars (0.2-0.4 is typical). Inside every entry and ratio. */
  spread: 0.3,
  bufferAtr: 0.1,
  /** Closed bars searched for triggers on each trading chart. */
  lookbackBars: 150,
} as const;

export const TRADE_TIMEFRAMES: Record<TradingMode, ChartTimeframe[]> = {
  scalp: ["1m", "5m", "15m"],
  day: ["15m", "30m", "1H"],
  swing: ["4H", "1D"],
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

function context(b: Candle[]): Ctx {
  const closes = b.map((c) => c.close);
  return {
    atr: dmi(b).atr,
    ema20: ema(closes, 20),
    sma10: sma(closes, 10),
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    sma100: sma(closes, 100),
    sma200: sma(closes, 200),
  };
}

interface Candidate {
  setup: ActiveSetup;
  /** Bar index of the trigger, and of the first bar that touched the stop or target (Infinity: still active). */
  index: number;
  doneAt: number;
  outcome: "target" | "stop" | null;
}

/** The direction chart's state at a moment: the last bar closed by then. */
function directionAt(dir: Candle[], d: Dmi, period: number, closeTime: number) {
  let j = -1;
  for (let k = dir.length - 1; k >= 0; k--) {
    if (dir[k].time + period <= closeTime) {
      j = k;
      break;
    }
  }
  const adx = j >= 0 ? d.adx[j] : NaN;
  const before = j - SETUP_RULES.adxRiseBars >= 0 ? d.adx[j - SETUP_RULES.adxRiseBars] : NaN;
  const ok = adx > SETUP_RULES.minAdx && adx > before;
  const trend: "up" | "down" | "none" = !ok ? "none" : d.plusDi[j] > d.minusDi[j] ? "up" : "down";
  return { adx: Number.isFinite(adx) ? adx : null, rising: adx > before, trend };
}

function scanTimeframe(
  tf: ChartTimeframe,
  bars: Candle[],
  dirTf: ChartTimeframe,
  dirBars: Candle[],
  nowSec: number,
  spread: number,
): { candidates: Candidate[]; gate: SetupGate } {
  const period = TIMEFRAME_SECONDS[tf];
  const dirPeriod = TIMEFRAME_SECONDS[dirTf];
  const dirDmi = dmi(dirBars);
  const tradeDmi = dmi(bars);
  // The last bar is still forming (and Yahoo's newest bar can be partial): never a trigger.
  let closed = bars.length - 1;
  while (closed > 0 && bars[closed - 1].time + period > nowSec) closed--;

  const now = directionAt(dirBars, dirDmi, dirPeriod, nowSec);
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
      if (!(tradeDmi.adx[i] > SETUP_RULES.minAdx)) continue;
      const closeTime = b[i].time + period;
      const dir = directionAt(dirBars, dirDmi, dirPeriod, closeTime);
      if (dir.trend !== (side === "long" ? "up" : "down")) continue;

      for (const detect of DETECTORS) {
        const raw = detect(b, i, x);
        if (!raw) continue;
        if ((busyUntil.get(raw.pattern) ?? -1) >= i) continue; // one setup per pattern and side at a time

        const fill = b[i].close + spread;
        const stop = raw.stopAnchor - (spread + SETUP_RULES.bufferAtr * x.atr[i]);
        const risk = fill - stop;
        if (!(risk > 0)) continue;
        const target = raw.target ?? fill + 2 * risk + spread;
        const rr = (target - fill) / risk;
        if (!(rr >= SETUP_RULES.minRewardToRisk)) continue;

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
  return { candidates, gate };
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

  for (const tf of TRADE_TIMEFRAMES[mode]) {
    const dirTf = DIRECTION_TIMEFRAME[tf]!;
    const b = bars[tf];
    const d = bars[dirTf];
    if (!b?.length || !d?.length) {
      gates.push({ tf, directionTf: dirTf, adx: null, adxRising: false, trend: "none", tradeAdx: null, data: false });
      continue;
    }
    const { candidates, gate } = scanTimeframe(tf, b, dirTf, d, nowSec, spread);
    gates.push(gate);
    all.push(...candidates);
  }

  const shifted = (s: ActiveSetup): ActiveSetup => ({
    ...s,
    levels: {
      entry: round2(s.levels.entry + shift),
      stopLoss: round2(s.levels.stopLoss + shift),
      takeProfit: round2(s.levels.takeProfit + shift),
      rewardToRisk: Math.round(s.levels.rewardToRisk * 100) / 100,
    },
  });

  const active = all
    .filter((c) => c.outcome === null)
    .sort((a, b) => RANK[b.setup.tf] - RANK[a.setup.tf] || Date.parse(b.setup.triggeredAt) - Date.parse(a.setup.triggeredAt));
  const closed = all
    .filter((c) => c.outcome !== null)
    .sort((a, b) => Date.parse(b.setup.triggeredAt) - Date.parse(a.setup.triggeredAt))
    .slice(0, 30)
    .map((c) => ({ id: c.setup.id, outcome: c.outcome! }));

  const best = active[0];
  return {
    status: best ? "active" : "wait",
    setup: best ? shifted(best.setup) : null,
    closed,
    gates,
    spread,
  };
}

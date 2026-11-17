/**
 * Exit management for the engine's signals: when NOT to wait for the original target. Pure; the same
 * rules run live (book.ts, on closed bars of the signal's chart) and in the backtest (on closed bars of
 * the signal's chart, with stops / targets checked on 1-minute bars in between).
 *
 * Every decision is made at the CLOSE of a bar of the signal's own chart, from information known then,
 * and takes effect after it (the backtest fills a market exit at the next 1-minute open). The initial
 * stop is never widened. Profit is always NET: entry already includes the spread, and commission +
 * slippage (COSTS) come off every result, so "break-even" means a stop at entry + costs.
 *
 *   BREAK EVEN       once the trade has gone `breakEvenAtR` in favor (best price, gross), the stop
 *                    moves to entry + costs (a stopped trade is then net zero, not a small loss).
 *   PROFIT LOCK      once it has gone `lockAtR`, the stop locks `lockR` net.
 *   DYNAMIC TRAIL    from `trailStartR`, the stop trails `trailAtr` ATR behind the best price,
 *                    `trailTightAtr` once momentum weakens (RSI rolling over from its high since entry).
 *   EARLY PROFIT     at least `earlyMinNetR` net at the close AND an exhaustion sign on that bar:
 *   EXIT               - a rejection candle against the trade (long: upper wick ≥ 50% of the range,
 *                        close in the lower 40%);
 *                      - an RSI divergence since entry (a higher high on a lower RSI);
 *                      - a failure at a confirmed swing level ahead (the high reached it, the close
 *                        stayed ≥ 0.25 ATR below it).
 *                    A price that merely ticks above entry never triggers it.
 *   RETRACEMENT      after at least `givebackMinMaxR`, giving back `givebackShare` of the best move
 *                    while still ≥ `givebackMinNetR` net: take what's left.
 *   INVALIDATION     the chart's regime turns against the trade (a TRENDING / REVERSAL / BREAKOUT
 *                    reading in the other direction): the thesis is gone, exit at the next price.
 *   TIME EXIT        after `maxBars` of the signal's chart: exit if net positive; after
 *                    `hardMaxBars`: exit regardless (a trade that goes nowhere ties up risk).
 */
import { EXIT_CONFIG, COSTS } from "./config";
import type { ChartContext } from "./context";
import type { RegimeSeries } from "./regime";
import type { StrategySetup, Variant } from "./types";

export type ExitKind = "target" | "stop" | "breakeven" | "profit-lock" | "trail" | "early-profit" | "retracement" | "invalidation" | "time";

/** Where a trade's management stands (side space: higher is better for the trade). */
export interface ExitState {
  /** The stop in force (side space). Never below the initial stop. */
  stop: number;
  phase: "initial" | "breakeven" | "lock" | "trail";
  /** Best price since entry (side space). */
  best: number;
  /** RSI at the best price (for divergence / rollover), and the bar it was set. */
  bestRsi: number;
  /** Closed bars of the signal's chart since the trigger. */
  bars: number;
}

/** A market exit decided at a bar's close, or nothing. */
export interface ExitDecision {
  exit: ExitKind | null;
  /** Why, in words (shown on the dashboard). */
  reason: string | null;
}

export interface ExitInput {
  setup: StrategySetup;
  /** The signal chart's context for the setup's side (side-space bars). */
  x: ChartContext;
  regime: RegimeSeries;
  /** Trigger bar index. */
  index: number;
}

const variantGroup = (v: Variant): "range" | "trend" => (v === "reversal" ? "range" : "trend");

/** The trade's levels in side space and the cost of a round trip in price. */
export function sideLevels(s: StrategySetup) {
  const d = s.side === "long" ? 1 : -1;
  const entry = d * s.entry;
  return { d, entry, stop: d * s.stopLoss, target: d * s.takeProfit, risk: s.risk, costs: COSTS.commission + COSTS.slippage };
}

export function initialState(inp: ExitInput): ExitState {
  const { entry, stop } = sideLevels(inp.setup);
  return { stop, phase: "initial", best: entry, bestRsi: inp.x.rsi[inp.index] ?? 50, bars: 0 };
}

/**
 * Update the management at the close of bar k of the signal's chart (k > trigger). Mutates `st`
 * (stop, phase, best) and returns a market exit decision for the next price, if any.
 * `enabled`: which rules run (the backtest compares variants; live uses EXIT_CONFIG.rules).
 */
export function manageAtClose(inp: ExitInput, st: ExitState, k: number, enabled = EXIT_CONFIG.rules): ExitDecision {
  const c = EXIT_CONFIG;
  const { x, setup } = inp;
  const { entry, risk, costs, d } = sideLevels(setup);
  const bar = x.b[k];
  const atr = x.atr[k];
  st.bars++;
  // A new best on a weaker RSI than the previous best: momentum divergence (read before updating).
  const newBest = bar.high > st.best;
  const divergence = newBest && st.bars > 2 && Number.isFinite(x.rsi[k]) && x.rsi[k] < st.bestRsi;
  if (newBest) {
    st.best = bar.high;
    st.bestRsi = x.rsi[k];
  }
  const mfeR = (st.best - entry) / risk;
  const netR = (bar.close - entry - costs) / risk;
  const raise = (level: number, phase: ExitState["phase"]) => {
    if (level > st.stop) {
      st.stop = level;
      st.phase = phase;
    }
  };

  // Protective stop moves (effective from the next price).
  if (enabled.breakEven && mfeR >= c.breakEvenAtR) raise(entry + costs, "breakeven");
  if (enabled.profitLock && mfeR >= c.lockAtR) raise(entry + costs + c.lockR * risk, "lock");
  const rolling = Number.isFinite(x.rsi[k]) && x.rsi[k] < st.bestRsi - c.rsiRolloverPoints;
  if (enabled.trail && mfeR >= c.trailStartR && atr > 0) raise(st.best - (rolling ? c.trailTightAtr : c.trailAtr) * atr, "trail");

  // Strategy invalidation: the chart's regime now reads the other way.
  const want = d;
  const reg = inp.regime.regime[k];
  const rdir = inp.regime.dir[k];
  if (enabled.invalidation && (reg === "trending" || reg === "reversal" || reg === "breakout") && rdir === -want) {
    return { exit: "invalidation", reason: `The ${setup.tf} regime turned ${reg} ${rdir > 0 ? "up" : "down"}, against the trade.` };
  }

  // Early profit: enough net profit AND a sign the move is exhausting.
  if (enabled.earlyProfit && netR >= c.earlyMinNetR) {
    const range = bar.high - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);
    const rejection = range > 0 && upperWick >= 0.5 * range && (bar.close - bar.low) / range <= 0.4;
    const level = nearestSwingAbove(x, k, entry);
    const failedAtLevel = level !== null && atr > 0 && bar.high >= level - 0.1 * atr && bar.close <= level - 0.25 * atr;
    const sign = rejection ? "a rejection candle" : divergence ? "an RSI divergence" : failedAtLevel ? "a failure at the swing level ahead" : null;
    if (sign) return { exit: "early-profit", reason: `${netR.toFixed(2)}R net with ${sign}: taking the profit before the target.` };
  }

  // Retracement after a favorable move.
  if (enabled.retracement && mfeR >= c.givebackMinMaxR && netR >= c.givebackMinNetR) {
    const given = (st.best - bar.close) / (st.best - entry);
    if (given >= c.givebackShare) return { exit: "retracement", reason: `Gave back ${Math.round(given * 100)}% of a ${mfeR.toFixed(1)}R move: keeping ${netR.toFixed(2)}R net.` };
  }

  // Time.
  const limits = c.maxBars[variantGroup(setup.variant)];
  if (enabled.time && st.bars >= limits.soft && netR > 0) return { exit: "time", reason: `${st.bars} bars without reaching the target: taking ${netR.toFixed(2)}R net.` };
  if (enabled.time && st.bars >= limits.hard) return { exit: "time", reason: `${st.bars} bars: the trade went nowhere; closing it (${netR.toFixed(2)}R net).` };
  return { exit: null, reason: null };
}

/**
 * The nearest confirmed swing high above `price` among the last few confirmed by bar k (the structure
 * the trade is running into). Pivots are ordered by confirmation, so a binary search finds them.
 */
function nearestSwingAbove(x: ChartContext, k: number, price: number): number | null {
  const hs = x.highs;
  let lo = 0;
  let hi = hs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (hs[m].confirmedAt <= k) lo = m + 1;
    else hi = m;
  }
  let best: number | null = null;
  for (let j = lo - 1; j >= Math.max(0, lo - 10); j--) if (hs[j].price > price && (best === null || hs[j].price < best)) best = hs[j].price;
  return best;
}

/** The kind of a stop exit, from the phase the stop was in. */
export const stopKind = (st: ExitState): ExitKind => (st.phase === "initial" ? "stop" : st.phase === "breakeven" ? "breakeven" : st.phase === "lock" ? "profit-lock" : "trail");

/** 1-minute bars (real prices) for intrabar execution; sorted by time. */
export interface MinuteSeries {
  time: number[];
  open: number[];
  high: number[];
  low: number[];
}

export interface ManagedResult {
  /** Null while the trade is still open at the end of the data. */
  exit: ExitKind | null;
  reason: string | null;
  /** Fill price (real) and when (Unix seconds); null while open. */
  price: number | null;
  time: number | null;
  /** Net R after costs (null while open). */
  netR: number | null;
  grossR: number | null;
  state: ExitState;
  /** A market exit decided at the last closed bar, not filled yet (live: "exit now"). */
  pending: ExitDecision | null;
}

/**
 * Walk a trade from its trigger to its exit. Inside each bar of the signal's chart, the stop and the
 * target are checked on 1-minute bars when `minutes` is given (else on the bar itself), the stop
 * first; a gap through the stop fills at the open; the target fills at the target (never better). At
 * each bar's close the manager runs; a market exit it decides fills at the next minute's open (or the
 * next bar's open). `closed`: bars 0..closed−1 of the chart are closed (the forming bar is never used).
 */
export function manageTrade(
  inp: ExitInput & { bars: { time: number; open: number; high: number; low: number; close: number }[]; period: number; closed: number },
  rules: typeof EXIT_CONFIG.rules = EXIT_CONFIG.rules,
  minutes?: MinuteSeries,
): ManagedResult {
  const { setup } = inp;
  const { d, entry, target, risk, costs } = sideLevels(setup);
  const st = initialState(inp);
  let pending: ExitDecision | null = null;
  const done = (exit: ExitKind, sidePrice: number, time: number, reason: string | null): ManagedResult => {
    const grossR = (sidePrice - entry) / risk;
    return { exit, reason, price: Math.round(d * sidePrice * 100) / 100, time, grossR: Math.round(grossR * 1000) / 1000, netR: Math.round((grossR - costs / risk) * 1000) / 1000, state: st, pending: null };
  };
  /** One price step: open / high / low in side space. Returns an exit or null. */
  const step = (o: number, hi: number, lo: number, t: number): ManagedResult | null => {
    if (pending?.exit) return done(pending.exit, o, t, pending.reason);
    if (o <= st.stop) return done(stopKind(st), o, t, null);
    if (lo <= st.stop) return done(stopKind(st), st.stop, t, null);
    if (hi >= target) return done("target", target, t, null);
    return null;
  };
  let j = 0;
  if (minutes) {
    const t0 = inp.bars[inp.index].time + inp.period;
    let lo = 0;
    let hi = minutes.time.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (minutes.time[m] < t0) lo = m + 1;
      else hi = m;
    }
    j = lo;
  }
  for (let k = inp.index + 1; k < inp.closed; k++) {
    const bar = inp.bars[k];
    if (minutes) {
      const end = bar.time + inp.period;
      while (j < minutes.time.length && minutes.time[j] < end) {
        const t = minutes.time[j];
        const r = d > 0 ? step(minutes.open[j], minutes.high[j], minutes.low[j], t) : step(-minutes.open[j], -minutes.low[j], -minutes.high[j], t);
        if (r) return r;
        j++;
      }
    } else {
      const r = d > 0 ? step(bar.open, bar.high, bar.low, bar.time) : step(-bar.open, -bar.low, -bar.high, bar.time);
      if (r) return r;
    }
    const decision = manageAtClose(inp, st, k, rules);
    if (decision.exit) pending = decision;
  }
  return { exit: null, reason: null, price: null, time: null, netR: null, grossR: null, state: st, pending };
}

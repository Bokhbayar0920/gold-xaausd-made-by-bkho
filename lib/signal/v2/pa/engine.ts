/**
 * R003 price-action detector (XAUUSD_HIGH_PROB_PA_FROZEN, pa_monitor/FROZEN.json). Pure: bars in, state out.
 *
 *   W1/D1/H4/H1 all UP (BUY) or all DOWN (SELL)  ->  M30 not sideways, no opposite BOS  ->  H4 discount/premium
 *   ->  sweep of an M15/M30 swing inside an H1/H4/D1 key zone  ->  strong BOS  ->  M5 FVG (else OB)
 *   ->  M1 touch-and-reject  ->  fixed SL / TP, R:R >= 2.
 *
 * Closed bars only (a bar still forming at `nowSec` is dropped). SELL runs on the mirrored series (prices
 * negated), so both sides follow identical code. Nothing here reads a later bar than `nowSec`, places an
 * order, or calls the network. UNTESTED: no edge is claimed.
 */
import type { Candle } from "../../../types";
import { mirror } from "../indicators";
import { PA, PA_REGISTRY_ID, PA_SYSTEM, PA_TFS, PA_TF_SECONDS, type PaTf } from "./params";
import type { Gate, KeyZoneHit, PaBars, PaSignal, PaState, Side, Swing, SweepProgress, SweepTf, TfStatus, TfTrend } from "./types";

const cents = (x: number) => Math.round(x * 100) / 100;
const floorCent = (x: number) => Math.floor(x * 100 + 1e-7) / 100;

/** Bars whose close time has passed (a forming bar is dropped). */
export function closedBars(bars: Candle[], tf: PaTf, nowSec: number): Candle[] {
  const len = PA_TF_SECONDS[tf];
  let n = bars.length;
  while (n > 0 && bars[n - 1].time + len > nowSec) n--;
  return n === bars.length ? bars : bars.slice(0, n);
}

/** Wilder ATR(n) per bar (NaN until index n). */
export function atrSeries(b: Candle[], n: number = PA.ATR_PERIOD): number[] {
  const out = new Array<number>(b.length).fill(NaN);
  if (b.length <= n) return out;
  const tr = (k: number) => Math.max(b[k].high - b[k].low, Math.abs(b[k].high - b[k - 1].close), Math.abs(b[k].low - b[k - 1].close));
  let s = 0;
  for (let k = 1; k <= n; k++) s += tr(k);
  out[n] = s / n;
  for (let k = n + 1; k < b.length; k++) out[k] = (out[k - 1] * (n - 1) + tr(k)) / n;
  return out;
}

const lastAtr = (a: number[]): number | null => {
  const v = a[a.length - 1];
  return Number.isFinite(v) && v > 0 ? v : null;
};

/** Fractal swings (k bars each side, strict). A swing at i is confirmed once bar i+k has closed. */
export function swings(b: Candle[], k: number = PA.SWING_K): { highs: Swing[]; lows: Swing[] } {
  const highs: Swing[] = [];
  const lows: Swing[] = [];
  for (let i = k; i < b.length - k; i++) {
    let hi = true;
    let lo = true;
    for (let d = 1; d <= k && (hi || lo); d++) {
      if (!(b[i].high > b[i - d].high && b[i].high > b[i + d].high)) hi = false;
      if (!(b[i].low < b[i - d].low && b[i].low < b[i + d].low)) lo = false;
    }
    if (hi) highs.push({ i, time: b[i].time, price: b[i].high });
    if (lo) lows.push({ i, time: b[i].time, price: b[i].low });
  }
  return { highs, lows };
}

/** UP: last two swing highs and lows both rising; DOWN: both falling; else RANGE (or too few swings). */
export function trendOf(b: Candle[]): TfTrend {
  const { highs, lows } = swings(b);
  if (highs.length < PA.MIN_SWINGS_PER_SIDE || lows.length < PA.MIN_SWINGS_PER_SIDE) return "RANGE";
  const [h1, h2] = [highs[highs.length - 2].price, highs[highs.length - 1].price];
  const [l1, l2] = [lows[lows.length - 2].price, lows[lows.length - 1].price];
  if (h2 > h1 && l2 > l1) return "UP";
  if (h2 < h1 && l2 < l1) return "DOWN";
  return "RANGE";
}

type Closed = Record<PaTf, Candle[]>;

interface Candidate {
  tf: SweepTf;
  sweepIdx: number;
  sweepLow: number;
  sweptLevel: number;
  sweptTime: number;
  keyZone: KeyZoneHit;
  bosIdx: number | null;
  bosSwing: number;
}

const lastBefore = (list: Swing[], maxIndex: number, minIndex = -Infinity): Swing | null => {
  for (let j = list.length - 1; j >= 0; j--) {
    if (list[j].i <= maxIndex) return list[j].i >= minIndex ? list[j] : null;
  }
  return null;
};

/** Everything a BUY needs (SELL = the same on mirrored bars). Prices here are in the (possibly mirrored) space. */
interface BuyScan {
  gates: Gate[];
  progress: SweepProgress[];
  signal: Omit<PaSignal, "side"> | null;
  blockedBy: string | null;
}

function scanBuy(c: Closed, nowSec: number, entry: number, spread: number, cooldownActive: boolean, k: 1 | -1): BuyScan {
  /** A price of this (maybe mirrored) space, shown as the real price. */
  const px = (x: number) => cents(k * x);
  const gates: Gate[] = [];
  const progress: SweepProgress[] = [];
  let blockedBy: string | null = null;
  const block = (id: string, ok: boolean | null, text: string) => {
    gates.push({ id, ok, text });
    if (ok === false && blockedBy === null) blockedBy = text;
  };

  const atr: Partial<Record<PaTf, number[]>> = {};
  for (const tf of PA_TFS) atr[tf] = atrSeries(c[tf]);
  const atrLast = (tf: PaTf) => lastAtr(atr[tf]!);

  // --- M30 agreement (D2: not sideways)
  const m30 = c.M30;
  const m30Atr = atrLast("M30");
  let sideways: boolean | null = null;
  if (m30Atr !== null && m30.length >= PA.M30_SIDEWAYS_BARS) {
    const w = m30.slice(-PA.M30_SIDEWAYS_BARS);
    sideways = Math.max(...w.map((x) => x.high)) - Math.min(...w.map((x) => x.low)) < PA.M30_SIDEWAYS_ATR * m30Atr;
  }
  block("m30-not-sideways", sideways === null ? false : !sideways, sideways === null ? "M30: not enough history" : sideways ? "M30 is sideways (20-bar range < 3 ATR)" : "M30 is not sideways");

  // --- H4 discount (A2)
  const sw4 = swings(c.H4);
  const lo4 = sw4.lows[sw4.lows.length - 1];
  const hi4 = sw4.highs[sw4.highs.length - 1];
  let discountOk = false;
  let discountText = "H4: no confirmed swing high and low";
  if (lo4 && hi4 && hi4.price > lo4.price) {
    const limit = lo4.price + PA.DISCOUNT_FRACTION * (hi4.price - lo4.price);
    discountOk = entry <= limit;
    discountText = discountOk ? "Entry is in the H4 discount (lowest 40% of the swing range)" : "Entry is not in the H4 discount: mid-range / premium, skipped";
  } else if (lo4 && hi4) discountText = "H4 swing range is inverted (last swing high below last swing low), skipped";
  block("h4-discount", sideways === null || sideways ? null : discountOk, discountText);

  // --- key zones (A1)
  const zones: KeyZoneHit[] = [];
  for (const tf of ["H1", "H4", "D1"] as const) {
    const sw = swings(c[tf]);
    const s = sw.lows[sw.lows.length - 1];
    const a = atrLast(tf);
    if (s && a !== null) zones.push({ tf, swingPrice: s.price, swingTime: s.time, low: s.price - PA.ZONE_BELOW_ATR * a, high: s.price + PA.ZONE_ABOVE_ATR * a });
  }

  // --- M30 opposite-BOS helper (D3), evaluated per sweep bar
  const m30sw = swings(m30);
  const oppositeBos = (sweepOpen: number): boolean => {
    // Only M30 bars that had already closed when the sweep bar opened (D3), never the one that straddles it.
    let last = m30.length - 1;
    while (last >= 0 && m30[last].time + PA_TF_SECONDS.M30 > sweepOpen) last--;
    for (let k = Math.max(1, last - PA.M30_OPPOSITE_BOS_BARS + 1); k <= last; k++) {
      const s = lastBefore(m30sw.lows, k - 1 - PA.SWING_K);
      if (s && m30[k].close < s.price) return true;
    }
    return false;
  };

  const pre = blockedBy === null;
  let best: { cand: Candidate; zoneKind: "FVG" | "OB"; zone: { low: number; high: number; time: number }; leg: number; bosBar: Candle; trig: Candle | null } | null = null;
  const m1 = c.M1;
  const m5 = c.M5;
  const atrM15 = atrLast("M15");

  for (const tf of ["M15", "M30"] as const) {
    const bars = c[tf];
    const len = PA_TF_SECONDS[tf];
    const a = atr[tf]!;
    const sw = swings(bars);
    let stage: SweepProgress["stage"] = "none";
    let text = `${tf}: no sweep of a swing ${k === 1 ? "low" : "high"} yet`;
    const reach = PA.BOS_WINDOW_BARS + Math.ceil((PA.VALIDITY_HOURS * 3600) / len) + 1;
    for (let s = bars.length - 1; s >= Math.max(PA.SWING_K + 1, bars.length - reach); s--) {
      const P = lastBefore(sw.lows, s - 1 - PA.SWING_K, s - PA.SWEEP_LOOKBACK_BARS);
      if (!P) continue;
      const bar = bars[s];
      if (!(bar.low < P.price && bar.close > P.price)) continue;
      // The sweep extreme must be inside an H1/H4/D1 key zone.
      const kz = zones.find((z) => bar.low >= z.low && bar.low <= z.high);
      if (!kz) {
        if (stage === "none") text = `${tf}: swing ${k === 1 ? "low" : "high"} swept at ${px(bar.low)} but not inside an H1/H4/D1 key zone`;
        continue;
      }
      const H = lastBefore(sw.highs, s - 1 - PA.SWING_K);
      if (!H) continue;
      // Strong BOS within 12 bars; a close under the sweep low first kills the setup.
      let bosIdx = -1;
      let dead = false;
      for (let j = s + 1; j <= Math.min(bars.length - 1, s + PA.BOS_WINDOW_BARS); j++) {
        if (bars[j].close < bar.low) {
          dead = true;
          break;
        }
        const range = bars[j].high - bars[j].low;
        const body = Math.abs(bars[j].close - bars[j].open);
        if (bars[j].close > H.price && range > 0 && body >= PA.BOS_BODY_FRACTION * range && Number.isFinite(a[j]) && range >= PA.BOS_RANGE_ATR * a[j]) {
          bosIdx = j;
          break;
        }
      }
      if (dead) continue;
      if (bosIdx === -1) {
        if (stage === "none") {
          stage = "sweep";
          text = `${tf}: swing ${k === 1 ? "low" : "high"} swept (${px(P.price)}), waiting for a strong BOS ${k === 1 ? "above" : "below"} ${px(H.price)}`;
        }
        continue;
      }
      const bosBar = bars[bosIdx];
      const bosClose = bosBar.time + len;
      if (nowSec - bosClose > PA.VALIDITY_HOURS * 3600) continue; // expired
      // D4: a closed M1 bar under the sweep low after the sweep ends the setup.
      if (m1.some((x) => x.time >= bar.time && x.close < bar.low)) continue;
      // M30 opposite BOS before the sweep (D3).
      if (oppositeBos(bar.time)) {
        if (stage === "none" || stage === "sweep") {
          stage = "blocked";
          text = `${tf}: sweep + BOS found but M30 showed an opposite BOS before the sweep`;
        }
        continue;
      }
      const leg = bosBar.high - bar.low;
      const limit = bar.low + PA.LEG_HALF * leg;
      // M5 zone inside the leg's window: FVG first, then OB, most recent unmitigated.
      const w = m5.map((x, idx) => ({ x, idx })).filter((o) => o.x.time >= bar.time && o.x.time + 300 <= bosClose);
      const unmitigated = (afterIdx: number, bottom: number) => !m5.slice(afterIdx + 1).some((x) => x.close < bottom);
      let zone: { kind: "FVG" | "OB"; low: number; high: number; time: number } | null = null;
      for (let q = w.length - 1; q >= 2 && !zone; q--) {
        if (w[q].idx - w[q - 2].idx !== 2) continue;
        const lo = w[q - 2].x.high;
        const hi = w[q].x.low;
        if (lo < hi && hi <= limit && unmitigated(w[q].idx, lo)) zone = { kind: "FVG", low: lo, high: hi, time: w[q - 2].x.time };
      }
      for (let q = w.length - 2; q >= 0 && !zone; q--) {
        const o = w[q].x;
        const next = w[q + 1].x;
        if (o.close < o.open && next.close > o.high && o.high <= limit && unmitigated(w[q + 1].idx, o.low)) zone = { kind: "OB", low: o.low, high: o.high, time: o.time };
      }
      if (!zone) {
        if (stage === "none" || stage === "sweep") {
          stage = "bos";
          text = `${tf}: sweep + strong BOS found, no unmitigated M5 FVG/OB in the cheaper half of the leg`;
        }
        continue;
      }
      // M1 retest: the first closed M1 bar after the BOS close that touches the zone top and closes back above it.
      const trig = m1.find((x) => x.time >= bosClose && x.time + 60 <= bosClose + PA.VALIDITY_HOURS * 3600 && x.low <= zone!.high && x.close > zone!.high && x.close > x.open) ?? null;
      const cand: Candidate = { tf, sweepIdx: s, sweepLow: bar.low, sweptLevel: P.price, sweptTime: P.time, keyZone: kz, bosIdx, bosSwing: H.price };
      if (!trig) {
        if (stage !== "signal" && stage !== "waiting-retest") {
          stage = "waiting-retest";
          text = `${tf}: sweep, BOS and M5 ${zone.kind} ${Math.min(px(zone.low), px(zone.high))}-${Math.max(px(zone.low), px(zone.high))} ready; waiting for the M1 retest`;
        }
        continue;
      }
      stage = "signal";
      text = `${tf}: M1 retest closed at ${new Date((trig.time + 60) * 1000).toISOString().slice(11, 19)} UTC`;
      if (!best || trig.time > best.trig!.time) best = { cand, zoneKind: zone.kind, zone: { low: zone.low, high: zone.high, time: zone.time }, leg, bosBar, trig };
    }
    progress.push({ tf, stage, text });
  }

  block("sweep-bos-zone-retest", pre ? best !== null : null, best ? "Sweep + strong BOS + M5 zone + M1 retest found" : "No complete sweep → BOS → M5 zone → M1 retest setup");
  if (!best || !pre) return { gates, progress, signal: null, blockedBy };

  // Freshness (D5) and cooldown.
  const trigClose = best.trig!.time + 60;
  block("fresh", nowSec - trigClose <= PA.FRESH_SECONDS, nowSec - trigClose <= PA.FRESH_SECONDS ? "The retest closed within the last 180 s" : "The retest closed more than 180 s ago: not signalled (no late alerts)");
  block("cooldown", !cooldownActive, cooldownActive ? "A same-direction signal fired within the last 4 h" : "No same-direction signal in the last 4 h");
  if (blockedBy !== null) return { gates, progress, signal: null, blockedBy };

  // Fixed SL / TP.
  if (atrM15 === null) {
    block("m15-atr", false, "M15: not enough history for ATR(14)");
    return { gates, progress, signal: null, blockedBy };
  }
  const sl = floorCent(best.cand.sweepLow - (PA.SL_BUFFER_ATR_M15 * atrM15 + spread));
  const risk = cents(entry - sl);
  const tps: number[] = [];
  for (const tf of ["H1", "H4", "D1"] as const) {
    const sw = swings(c[tf]);
    for (const h of sw.highs) {
      if (h.price <= entry) continue;
      const swept = c[tf].slice(h.i + 1).some((x) => x.high >= h.price); // D6
      if (!swept) tps.push(h.price);
    }
  }
  const tp = tps.length ? floorCent(Math.min(...tps)) : null;
  block("tp-structure", tp !== null && tp > entry, tp !== null && tp > entry ? "Next unswept H1/H4/D1 swing high found" : "No unswept structure level beyond the entry: no TP");
  if (blockedBy !== null || tp === null) return { gates, progress, signal: null, blockedBy };
  const rrExact = (tp - entry) / risk;
  const rr = Math.round(rrExact * 100) / 100;
  block("risk-bounds", risk > 0 && risk >= PA.RISK_MIN_ATR_M15 * atrM15 && risk <= PA.RISK_MAX_ATR_M15 * atrM15, `Risk ${risk.toFixed(2)} vs ATR(M15) ${atrM15.toFixed(2)}: allowed 0.5-4.0 ATR`);
  block("spread", risk > 0 && spread <= PA.SPREAD_MAX_FRACTION_OF_RISK * risk, `Spread ${spread.toFixed(2)} vs 10% of the risk ${(PA.SPREAD_MAX_FRACTION_OF_RISK * risk).toFixed(2)}`);
  block("rr", rrExact >= PA.MIN_RR - 1e-9, `R:R ${rrExact.toFixed(2)} (minimum 2.0)`);
  if (blockedBy !== null) return { gates, progress, signal: null, blockedBy };

  const cand = best.cand;
  const sweepBar = c[cand.tf][cand.sweepIdx];
  return {
    gates,
    progress,
    blockedBy: null,
    signal: {
      id: `pa:${cand.tf}:@:${sweepBar.time}`,
      sweepTf: cand.tf,
      entry,
      stopLoss: sl,
      takeProfit: tp,
      rewardToRisk: rr,
      risk,
      atrM15,
      spread,
      keyZone: cand.keyZone,
      sweep: { time: sweepBar.time, extreme: cand.sweepLow, sweptLevel: cand.sweptLevel, sweptTime: cand.sweptTime },
      bos: { time: best.bosBar.time, close: best.bosBar.close, sweptSwing: cand.bosSwing },
      zone: { kind: best.zoneKind, ...best.zone },
      trigger: { time: best.trig!.time, closeTime: trigClose },
      triggeredAt: new Date(trigClose * 1000).toISOString(),
      reasons: [],
    },
  };
}

/** Map a signal found in mirrored space back to real prices. */
function unmirror(sig: Omit<PaSignal, "side">, side: Side, sweepTf: SweepTf): PaSignal {
  const k = side === "BUY" ? 1 : -1;
  const p = (x: number) => (k === 1 ? x : -x);
  const zl = k === 1 ? sig.zone.low : p(sig.zone.high);
  const zh = k === 1 ? sig.zone.high : p(sig.zone.low);
  const kzl = k === 1 ? sig.keyZone.low : p(sig.keyZone.high);
  const kzh = k === 1 ? sig.keyZone.high : p(sig.keyZone.low);
  const id = `pa:${sweepTf}:${side === "BUY" ? "buy" : "sell"}:${sig.sweep.time}`;
  const out: PaSignal = {
    ...sig,
    id,
    side,
    entry: p(sig.entry),
    stopLoss: p(sig.stopLoss),
    takeProfit: p(sig.takeProfit),
    keyZone: { ...sig.keyZone, swingPrice: p(sig.keyZone.swingPrice), low: kzl, high: kzh },
    sweep: { ...sig.sweep, extreme: p(sig.sweep.extreme), sweptLevel: p(sig.sweep.sweptLevel) },
    bos: { ...sig.bos, close: p(sig.bos.close), sweptSwing: p(sig.bos.sweptSwing) },
    zone: { ...sig.zone, low: zl, high: zh },
  };
  const t = (s: number) => new Date(s * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const dir = side === "BUY" ? "low" : "high";
  out.reasons = [
    `${sig.keyZone.tf} key zone ${cents(kzl)}-${cents(kzh)} around the ${sig.keyZone.tf} swing ${dir} ${cents(out.keyZone.swingPrice)} (${t(sig.keyZone.swingTime)})`,
    `${sweepTf} liquidity sweep: swing ${dir} ${cents(out.sweep.sweptLevel)} (${t(sig.sweep.sweptTime)}) taken by the bar of ${t(sig.sweep.time)}, extreme ${cents(out.sweep.extreme)}, closed back inside`,
    `${sweepTf} strong BOS: bar of ${t(sig.bos.time)} closed ${side === "BUY" ? "above" : "below"} ${cents(out.bos.sweptSwing)} (body >= 60% of range, range >= 1 ATR)`,
    `M5 ${sig.zone.kind} ${cents(zl)}-${cents(zh)} (bar of ${t(sig.zone.time)}), retested by the M1 bar closing at ${t(sig.trigger.closeTime)}`,
  ];
  return out;
}

export interface PaInput {
  bars: PaBars;
  nowSec: number;
  bid: number | null;
  ask: number | null;
  /** Epoch seconds of the last published signal per side (for the 4 h cooldown). */
  lastSignalAt?: Partial<Record<Side, number>>;
}

/** The full R003 evaluation: 8-timeframe status, gates, progress and (at most) one fresh signal. */
export function evaluatePa(input: PaInput): PaState {
  const { nowSec, bid, ask } = input;
  const closed = Object.fromEntries(PA_TFS.map((tf) => [tf, closedBars(input.bars[tf] ?? [], tf, nowSec)])) as Closed;
  const tfs: TfStatus[] = PA_TFS.map((tf) => {
    const b = closed[tf];
    const sw = swings(b);
    return {
      tf,
      bars: b.length,
      trend: trendOf(b),
      atr: lastAtr(atrSeries(b)),
      lastClose: b.length ? b[b.length - 1].close : null,
      lastSwingHigh: sw.highs.length ? sw.highs[sw.highs.length - 1].price : null,
      lastSwingLow: sw.lows.length ? sw.lows[sw.lows.length - 1].price : null,
      note: "",
    };
  });
  const trend = (tf: PaTf) => tfs.find((t) => t.tf === tf)!.trend;
  const htf = (["W1", "D1", "H4", "H1"] as const).map(trend);
  const direction: Side | null = htf.every((t) => t === "UP") ? "BUY" : htf.every((t) => t === "DOWN") ? "SELL" : null;
  const spread = bid !== null && ask !== null && ask >= bid ? cents(ask - bid) : null;
  const gates: Gate[] = [];
  const base = (extra: Partial<PaState>): PaState => ({ system: PA_SYSTEM, registryId: PA_REGISTRY_ID, evidence: "UNTESTED", nowSec, bid, ask, spread, direction, tf: tfs, gates, progress: [], signal: null, blockedBy: null, ...extra });
  for (const t of tfs) t.note = ["W1", "D1", "H4", "H1"].includes(t.tf) ? (direction ? `agrees: ${t.trend}` : `${t.trend}`) : "";

  const enough = PA_TFS.every((tf) => closed[tf].length >= PA.ATR_PERIOD + 2 * PA.SWING_K + 2);
  gates.push({ id: "data", ok: enough, text: enough ? "All 8 timeframes have enough closed bars" : "Not enough closed bars on at least one timeframe" });
  if (!enough) return base({ blockedBy: gates[0].text });
  if (spread === null || bid === null || ask === null) {
    gates.push({ id: "tick", ok: false, text: "No valid bid/ask" });
    return base({ blockedBy: "No valid bid/ask" });
  }
  const alignText = `W1 ${trend("W1")}, D1 ${trend("D1")}, H4 ${trend("H4")}, H1 ${trend("H1")}`;
  gates.push({ id: "htf-alignment", ok: direction !== null, text: direction ? `Big timeframes agree: ${alignText}` : `No signal: sideways or disagreement (${alignText})` });
  if (!direction) return base({ blockedBy: gates[gates.length - 1].text });

  const cooldownActive = (() => {
    const at = input.lastSignalAt?.[direction];
    return at !== undefined && nowSec - at < PA.COOLDOWN_HOURS * 3600;
  })();
  const src: Closed = direction === "BUY" ? closed : (Object.fromEntries(PA_TFS.map((tf) => [tf, mirror(closed[tf])])) as Closed);
  const scan = scanBuy(src, nowSec, direction === "BUY" ? ask : -bid, spread, cooldownActive, direction === "BUY" ? 1 : -1);
  gates.push(...scan.gates);
  let signal: PaSignal | null = null;
  if (scan.signal) signal = unmirror(scan.signal, direction, scan.signal.sweepTf);
  return base({ progress: scan.progress, signal, blockedBy: signal ? null : scan.blockedBy });
}

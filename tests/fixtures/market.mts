// Deterministic synthetic XAUUSD markets for tests: 1-minute bars with alternating regimes (trend,
// range, quiet compression, volatility shocks), bucketed into every chart timeframe, plus a longer
// daily/weekly history. Seeded, so every run produces exactly the same candles.
import type { Candle } from "../../lib/types.ts";

export type Bars = Partial<Record<"1m" | "5m" | "15m" | "30m" | "1H" | "4H" | "1D" | "1W", Candle[]>>;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const rand = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
  return { rand, gauss };
}

export function bucket(bars: Candle[], seconds: number, align = (t: number) => Math.floor(t / seconds) * seconds): Candle[] {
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

/** Monday 00:00 UTC of the week (UNIX day 0 is a Thursday). */
export const monday = (t: number) => t - (((Math.floor(t / 86400) + 3) % 7) * 86400);

/**
 * Minute bars ending at `endSec`, with regimes switching every few hours: drift up / down (trend),
 * no drift and mean-reverting (range), very low volatility (compression), and rare shock bars.
 * Weekends are skipped like a real gold market.
 */
export function minuteBars(seed: number, days: number, endSec: number, start = 4000): Candle[] {
  const { rand, gauss } = rng(seed);
  const end = Math.floor(endSec / 60) * 60;
  const out: Candle[] = [];
  let p = start;
  let drift = 0;
  let vol = 0.35;
  let anchor = p;
  let left = 0;
  for (let t = end - days * 86400; t <= end; t += 60) {
    const dow = new Date(t * 1000).getUTCDay();
    if (dow === 6 || (dow === 0 && new Date(t * 1000).getUTCHours() < 22) || (dow === 5 && new Date(t * 1000).getUTCHours() >= 21)) continue;
    if (left-- <= 0) {
      const r = rand();
      left = 120 + Math.floor(rand() * 360);
      anchor = p;
      if (r < 0.35) [drift, vol] = [(rand() < 0.5 ? 1 : -1) * (0.04 + rand() * 0.08), 0.3 + rand() * 0.2];
      else if (r < 0.7) [drift, vol] = [0, 0.25 + rand() * 0.2];
      else if (r < 0.9) [drift, vol] = [0, 0.08 + rand() * 0.05];
      else [drift, vol] = [(rand() < 0.5 ? 1 : -1) * 0.15, 0.6 + rand() * 0.4];
    }
    const o = p;
    const revert = drift === 0 ? (anchor - p) * 0.01 : 0;
    const shock = rand() < 0.0008 ? gauss() * 6 : 0;
    p += drift + revert + gauss() * vol + shock;
    const wick = Math.abs(gauss()) * vol * 0.6;
    out.push({ time: t, open: o, high: Math.max(o, p) + wick, low: Math.min(o, p) - Math.abs(gauss()) * vol * 0.6, close: p });
  }
  return out;
}

export function dailyBars(seed: number, days: number, endSec: number, start = 3000): Candle[] {
  const { rand, gauss } = rng(seed);
  const end = Math.floor(endSec / 86400) * 86400;
  const out: Candle[] = [];
  let p = start;
  let drift = 2;
  for (let i = days; i >= 0; i--) {
    if (rand() < 0.03) drift = (rand() - 0.4) * 8;
    const o = p;
    p += drift + gauss() * 12;
    out.push({ time: end - i * 86400, open: o, high: Math.max(o, p) + Math.abs(gauss()) * 6, low: Math.min(o, p) - Math.abs(gauss()) * 6, close: p });
  }
  return out;
}

/** Every chart timeframe for one synthetic market ending at `endSec` (the last bar of each still forming). */
export function syntheticMarket(seed: number, endSec: number, minuteDays = 14): Bars {
  const m1 = minuteBars(seed, minuteDays, endSec);
  const d1 = dailyBars(seed + 1000, 700, endSec, m1[0].open - 300);
  return {
    "1m": m1.slice(-1500),
    "5m": bucket(m1, 300),
    "15m": bucket(m1, 900),
    "30m": bucket(m1, 1800),
    "1H": bucket(m1, 3600),
    "4H": bucket(m1, 14400),
    "1D": d1,
    "1W": bucket(d1, 604800, monday),
  };
}

// Hand-built candle sequences for detector tests.
import type { Candle } from "../../lib/types.ts";

/** Start building 15-minute bars at `startIso`. */
export class Tape {
  bars: Candle[] = [];
  period: number;
  t: number;
  constructor(period = 900, t = Date.parse("2026-01-12T00:00:00Z") / 1000) {
    this.period = period;
    this.t = t;
  }
  add(open: number, high: number, low: number, close: number): this {
    this.bars.push({ time: this.t, open, high, low, close });
    this.t += this.period;
    return this;
  }
  /** Quiet oscillation around `mid`: each bar `range` tall. */
  flat(n: number, mid: number, range = 2, amp = 0.8): this {
    for (let k = 0; k < n; k++) {
      const c = mid + Math.sin((this.bars.length + k) / 3) * amp;
      const o = mid + Math.sin((this.bars.length + k - 1) / 3) * amp;
      this.add(o, Math.max(o, c) + range / 2, Math.min(o, c) - range / 2, c);
    }
    return this;
  }
  /** A steady drift of `step` per bar. */
  drift(n: number, step: number, range = 2): this {
    let p = this.bars.at(-1)?.close ?? 4000;
    for (let k = 0; k < n; k++) {
      const o = p;
      p += step + Math.sin(k) * Math.abs(step) * 0.3;
      this.add(o, Math.max(o, p) + range / 2, Math.min(o, p) - range / 2, p);
    }
    return this;
  }
  /** One more bar that is still forming (the scan never reads it). */
  forming(): Candle[] {
    const last = this.bars.at(-1)!;
    return [...this.bars, { time: this.t, open: last.close, high: last.close, low: last.close, close: last.close }];
  }
  /** Seconds just after the last closed bar (now), with one forming bar after it. */
  get now(): number {
    return this.t + 1;
  }
}

/** The same market upside down around `axis` (a bullish pattern becomes the bearish one). */
export const flipBars = (bars: Candle[], axis = 8000): Candle[] =>
  bars.map((b) => ({ time: b.time, open: axis - b.open, high: axis - b.low, low: axis - b.high, close: axis - b.close }));

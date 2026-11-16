/**
 * Asian range breakout for XAUUSD (Lien ch. 5: Asia is thin and range-bound, London is the most
 * volatile session and often breaks the Asian range; ch. 9: channel/range breakouts at the
 * European or US open; Bulkowski/Murphy rectangle measure rule for the target).
 *
 * Sessions are local times in their own IANA time zones (config ASIAN_CONFIG; DST via Intl,
 * sessions.ts). For each day:
 *   Range        the high and low of the bars wholly inside the Asian window (default 00:00–07:00
 *                UTC), at least 60% of its bars present, its height 1.5–25 ATR of the trading chart.
 *   Window       breakouts only during London (08:00–16:30 London time) or New York (08:00–12:00
 *                New York time) hours, after the Asian window closed.
 *   Breakout     a bar CLOSES beyond the range by 0.1 ATR, with a strong body (≥ 50% of its range
 *                and ≥ 0.6 ATR); not while the chart's ATR is ≥ 1.8× its median (shock conditions).
 *                The first such bar of the day per side. Stop: beyond the range's midpoint or the
 *                bar's other end, whichever is closer (spread + 0.1 ATR); target: the breakout
 *                level plus the range's height (the measure rule).
 *   Retest       after a breakout, within 12 bars: a bar touches the broken edge (within 0.1 ATR)
 *                and closes beyond it, with no close back inside the range before. Stop below the
 *                retest bar's low; the same target.
 *   False        a breakout followed, within 6 bars, by a close back inside the range: no retest
 *   breakout     is taken, and the dashboard marks it.
 * Spread and the reward floor are checked by the validator like every setup.
 */
import { TIMEFRAME_SECONDS } from "../../candles";
import { ASIAN_CONFIG } from "./config";
import { bodySize, barRange, closeLocation } from "./context";
import { barInSession, sessionDay } from "./sessions";
import { SIDES, candidateFrom, type ModuleResult, type ScanInput, type StrategyModule } from "./setup";
import type { Candidate, Zone } from "./types";

export const ASIAN_SOURCES = ["Lien ch. 5: session characteristics (Asia range-bound, London breaks it)", "Lien ch. 9: range and channel breakouts", "Bulkowski / Murphy: rectangle measure rule"];

interface DayRange {
  day: string;
  high: number;
  low: number;
  bars: number;
  /** Index of the last Asian bar. */
  lastIndex: number;
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export const asianRangeModule: StrategyModule = {
  id: "asian-range",
  scan(input: ScanInput): ModuleResult {
    const c = ASIAN_CONFIG;
    const period = TIMEFRAME_SECONDS[input.tf];
    const bars = input.bars;
    const last = input.closed - 1;
    const minutes = (toMinutes(c.asia.end) - toMinutes(c.asia.start) + 1440) % 1440 || 1440;
    const expected = (minutes * 60) / period;

    // Per bar: its Asian day, and whether it's an Asian / trading-window bar (real time only, side-independent).
    const day: string[] = [];
    const asian: boolean[] = [];
    const window: boolean[] = [];
    const from = Math.max(0, input.from - Math.ceil(86400 / period) - 2);
    for (let i = 0; i <= last; i++) {
      if (i < from) {
        day.push("");
        asian.push(false);
        window.push(false);
        continue;
      }
      const t = bars[i].time;
      day.push(sessionDay(t, c.asia));
      asian.push(barInSession(t, period, c.asia));
      window.push(barInSession(t, period, c.london) || barInSession(t, period, c.newYork));
    }
    // The Asian ranges, built from real bars (high/low swap on the mirror image).
    const ranges = new Map<string, DayRange>();
    for (let i = from; i <= last; i++) {
      if (!asian[i]) continue;
      const r = ranges.get(day[i]);
      if (r) {
        r.high = Math.max(r.high, bars[i].high);
        r.low = Math.min(r.low, bars[i].low);
        r.bars++;
        r.lastIndex = i;
      } else ranges.set(day[i], { day: day[i], high: bars[i].high, low: bars[i].low, bars: 1, lastIndex: i });
    }

    const candidates: Candidate[] = [];
    const zones: Zone[] = [];
    const states = new Map<string, string>();
    for (const side of SIDES) {
      const x = input.pair[side];
      const b = x.b;
      const done = new Set<string>(); // "<day>:breakout" / "<day>:retest" per side
      let open: { day: string; i: number; edge: number; height: number; failed: boolean } | null = null;
      for (let i = from; i <= last; i++) {
        const r = ranges.get(day[i]);
        if (!r || !window[i] || i <= r.lastIndex || r.bars < 0.6 * expected) continue;
        const atr = x.atr[i];
        if (!(atr > 0)) continue;
        // Side space: a long breaks the high; a short (mirror) breaks the low.
        const edge = side === "long" ? r.high : -r.low;
        const other = side === "long" ? r.low : -r.high;
        const height = edge - other;
        const mid = (edge + other) / 2;
        if (!(height >= c.minWidthAtr * atr && height <= c.maxWidthAtr * atr)) continue;
        const bar = b[i];
        const key = `${r.day}:${side}`;

        // A breakout from earlier today: false breakout, or a retest.
        if (open && open.day === r.day && i > open.i) {
          if (!open.failed && bar.close < edge && i - open.i <= c.falseBreakoutBars) {
            open.failed = true;
            states.set(r.day, `false breakout ${side === "long" ? "up" : "down"}`);
          } else if (
            !open.failed &&
            c.variants.retest &&
            !done.has(`${key}:retest`) &&
            i - open.i <= c.retestBars &&
            bar.low <= edge + 0.1 * atr &&
            bar.close > edge &&
            closeLocation(bar) >= 0.5 &&
            i >= input.from
          ) {
            done.add(`${key}:retest`);
            const cand = candidateFrom(
              {
                strategy: "asian-range",
                variant: "retest",
                side,
                i,
                stopAnchor: Math.min(bar.low, edge),
                stopBufferAtr: c.stopBufferAtr,
                target: edge + height,
                confirmations: [
                  { key: `asian-break:${input.tf}:${r.day}:${side}`, text: `Broke the Asian range (${height.toFixed(2)} high) ${(open.i < i ? i - open.i : 0)} bars earlier and held.` },
                  { key: `asian-retest:${input.tf}:${bars[i].time}`, text: "Retested the broken edge and closed beyond it." },
                ],
                invalidation: `A close back inside the Asian range (${side === "long" ? "below its high" : "above its low"}).`,
                explanation: `Asian range retest on ${input.tf}: the ${side === "long" ? "high" : "low"} broke and held as ${side === "long" ? "support" : "resistance"}.`,
                sources: ASIAN_SOURCES,
                zone: { low: other, high: edge, label: `Asian range ${r.day}` },
              },
              input,
            );
            if (cand) candidates.push(cand);
          }
        }

        if (done.has(`${key}:breakout`)) continue;
        const regimeRatio = input.regime.atrRatio[i];
        if (
          bar.close > edge + c.breakoutBufferAtr * atr &&
          bodySize(bar) >= c.minBodyShare * barRange(bar) &&
          bodySize(bar) >= c.minBodyAtr * atr &&
          bar.close > bar.open &&
          !(regimeRatio > c.maxAtrRatio)
        ) {
          done.add(`${key}:breakout`);
          open = { day: r.day, i, edge, height, failed: false };
          states.set(r.day, `broken ${side === "long" ? "up" : "down"}`);
          if (c.variants.breakout && i >= input.from) {
            const cand = candidateFrom(
              {
                strategy: "asian-range",
                variant: "breakout",
                side,
                i,
                stopAnchor: Math.max(mid, bar.low),
                stopBufferAtr: c.stopBufferAtr,
                target: edge + height,
                confirmations: [
                  { key: `asian-break:${input.tf}:${r.day}:${side}`, text: `Closed ${((bar.close - edge) / atr).toFixed(2)} ATR beyond the Asian range with a strong body (${Math.round((100 * bodySize(bar)) / barRange(bar))}% of the bar).` },
                ],
                invalidation: `A close back inside the Asian range within ${c.falseBreakoutBars} bars (false breakout).`,
                explanation: `Asian range breakout on ${input.tf} during the ${barInSession(bars[i].time, period, c.london) ? "London" : "New York"} session; target the range's height beyond the break.`,
                sources: ASIAN_SOURCES,
                zone: { low: other, high: edge, label: `Asian range ${r.day}` },
              },
              input,
            );
            if (cand) candidates.push(cand);
          }
        }
      }
    }

    // The latest day's range for the dashboard.
    const latest = [...ranges.values()].at(-1);
    if (latest) {
      const complete = last > latest.lastIndex && !asian[last];
      zones.push({
        strategy: "asian-range",
        tf: input.tf,
        kind: "asian-range",
        side: null,
        low: Math.round(latest.low * 100) / 100,
        high: Math.round(latest.high * 100) / 100,
        state: states.get(latest.day) ?? (complete ? "set" : "forming"),
        since: bars[latest.lastIndex].time,
        label: `Asian range ${latest.day}`,
      });
    }
    return { candidates, zones };
  },
};

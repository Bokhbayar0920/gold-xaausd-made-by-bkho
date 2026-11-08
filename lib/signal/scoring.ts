/**
 * The point score behind the verdict (see DirectionScore in lib/types.ts):
 * two technical inputs added in Step 4, the calendar discount, and the
 * direction score the dashboard's gauge shows.
 *
 * Points per input (the components' weights):
 *   technical    daily trend 15, hourly trend 10, MACD 7.5, RSI 7.5,
 *                order blocks & sweeps 12, long-term EMAs 8          = 60
 *   fundamental  dollar index 20, 10-year yield 20                   = 40
 *
 * Every input scores −1…+1; points = Σ weight × score over the inputs with
 * data, rescaled to 100. A release within 48 hours then discounts the total
 * by 0.3 × its risk weight (CPI 24%, the Fed 27%).
 */
import { fmtLevel } from "../format";
import type { SignalComponent } from "../market-api";
import type { Candle, DirectionScore, StructureTally } from "../types";
import { liquiditySweeps, orderBlocks } from "./agents/technical";
import { ema, last, swings } from "./indicators";

export const SCORE_WEIGHTS = {
  d1Trend: 15,
  h1Trend: 10,
  macd: 7.5,
  rsi: 7.5,
  structure: 12,
  emaLong: 8,
  dxy: 20,
  us10y: 20,
} as const satisfies Record<SignalComponent["id"], number>;

/** The largest share of the score a release can remove (× its 0–1 risk weight). */
export const MAX_CALENDAR_DISCOUNT = 0.3;

const finite = (x: number | undefined): x is number => typeof x === "number" && Number.isFinite(x);
const clamp = (x: number) => Math.min(1, Math.max(-1, x));

/** How fast an order block or sweep fades: weight halves roughly every 33 hours (e-folding 48 h). */
const STRUCTURE_HALF_LIFE_H = 48;

interface Zone {
  low: number;
  high: number;
  time: number;
  /** Nearness × freshness, 0–1. */
  weight: number;
}

/** One zone per overlapping group (an order block and the sweep on the same candle are one level). */
function mergeOverlapping(zones: Zone[], gap: number): Zone[] {
  const sorted = [...zones].sort((a, b) => a.low - b.low);
  const out: Zone[] = [];
  for (const z of sorted) {
    const prev = out[out.length - 1];
    if (prev && z.low <= prev.high + gap) {
      prev.high = Math.max(prev.high, z.high);
      prev.weight = Math.max(prev.weight, z.weight); // the strongest member counts, not the sum
    } else out.push({ ...z });
  }
  return out;
}

/** Sweeps of the same level count once: keep the latest sweep per swept swing. */
function oneSweepPerLevel<T extends { time?: number; low: number; high: number }>(sweeps: T[], level: (c: T) => number): T[] {
  const latest = new Map<number, T>();
  for (const c of sweeps) {
    const k = level(c);
    const seen = latest.get(k);
    if (!seen || (c.time ?? 0) > (seen.time ?? 0)) latest.set(k, c);
  }
  return [...latest.values()];
}

/**
 * Order blocks and liquidity sweeps on H1 (the same for every trading mode, so the
 * verdict is too). Demand below price (bullish OBs, sweeps of lows) is support that
 * could hold a dip; supply above (bearish OBs, sweeps of highs) could cap a rally.
 *
 * To measure structure rather than echo the trend:
 *   - a level swept several bars in a row counts once (the latest sweep);
 *   - overlapping levels on one side merge into one zone (strongest member counts);
 *   - each zone is weighted by nearness, 1 / (1 + distance / half a daily range),
 *     and freshness, exp(−age / 48 h), so week-old levels fade;
 *   - score = tanh((demand − supply) / 2): one level alone moves it by at most ±0.46,
 *     and it takes several fresh, close zones on one side to approach ±1.
 */
export function structureComponent(
  hourly: Candle[],
  price: number,
  atrD: number,
  atrH: number,
): { component: SignalComponent; tally: StructureTally } {
  const weight = SCORE_WEIGHTS.structure;
  const label = "Order blocks & sweeps";
  const empty: StructureTally = { bullish: { orderBlocks: 0, sweeps: 0 }, bearish: { orderBlocks: 0, sweeps: 0 } };
  if (hourly.length < 30 || !finite(atrD) || !finite(atrH) || atrD <= 0 || atrH <= 0) {
    return {
      component: {
        id: "structure", label, group: "technical", score: 0, weight, available: false,
        reading: "Not enough data",
        sentence: "There isn't enough hourly history to map order blocks and liquidity sweeps, so they're left out.",
      },
      tally: empty,
    };
  }
  const sw = swings(hourly, 3);
  const reach = atrD; // only levels within a day's range of price count
  // "Now" is the end of the last closed bar: deterministic, and the same in every mode.
  const nowSec = hourly[hourly.length - 1].time + 3600;
  const near = (dist: number) => 1 / (1 + Math.max(0, dist) / (0.5 * atrD));
  const fresh = (time: number | undefined) => Math.exp(-Math.max(0, nowSec - (time ?? nowSec)) / (STRUCTURE_HALF_LIFE_H * 3600));

  // Demand: below price (or straddling it). Supply: above price.
  const demandOB = orderBlocks(hourly, "long", atrH, 120).filter((c) => c.low < price && price - c.high <= reach);
  const demandSw = oneSweepPerLevel(
    liquiditySweeps(hourly, "long", sw.lows, 72).filter((c) => c.low < price && price - c.high <= reach),
    (c) => c.high, // a long sweep's high is the swept low
  );
  const supplyOB = orderBlocks(hourly, "short", atrH, 120).filter((c) => c.high > price && c.low - price <= reach);
  const supplySw = oneSweepPerLevel(
    liquiditySweeps(hourly, "short", sw.highs, 72).filter((c) => c.high > price && c.low - price <= reach),
    (c) => c.low, // a short sweep's low is the swept high
  );

  const zones = (cs: { low: number; high: number; time?: number }[], dist: (c: { low: number; high: number }) => number) =>
    mergeOverlapping(
      cs.map((c) => ({ low: c.low, high: c.high, time: c.time ?? nowSec, weight: near(dist(c)) * fresh(c.time) })),
      0.05 * atrD,
    );
  const demandZones = zones([...demandOB, ...demandSw], (c) => price - c.high);
  const supplyZones = zones([...supplyOB, ...supplySw], (c) => c.low - price);
  const demand = demandZones.reduce((s, z) => s + z.weight, 0);
  const supply = supplyZones.reduce((s, z) => s + z.weight, 0);
  const score = Math.tanh((demand - supply) / 2);
  const tally: StructureTally = {
    bullish: { orderBlocks: demandOB.length, sweeps: demandSw.length },
    bearish: { orderBlocks: supplyOB.length, sweeps: supplySw.length },
  };

  const part = (ob: number, swp: number) =>
    [ob ? `${ob} order block${ob > 1 ? "s" : ""}` : "", swp ? `${swp} swept level${swp > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ") || "nothing";
  const below = part(demandOB.length, demandSw.length);
  const above = part(supplyOB.length, supplySw.length);
  const sentence =
    demandZones.length + supplyZones.length === 0
      ? "No active order blocks or liquidity sweeps within a day's range of price, so structure is neutral."
      : `Below price, ${below} could hold a dip; above it, ${above} could cap a rally${
          Math.abs(score) < 0.1 ? ", so they roughly balance." : score > 0 ? ", so demand outweighs supply." : ", so supply outweighs demand."
        }`;
  return {
    component: {
      id: "structure", label, group: "technical", score, weight, available: true,
      reading: `${demandZones.length} below · ${supplyZones.length} above`,
      sentence,
    },
    tally,
  };
}

/**
 * Price against the 100- and 200-day EMAs: +1 above both, −1 below both, 0 split.
 * The full sentence quotes the averages' prices; previews get a version without them
 * (the 200-day EMA can be a swing target).
 */
export function emaLongComponent(price: number, dailyCloses: number[]): { component: SignalComponent; sides: { period: number; side: "above" | "below" }[] } {
  const weight = SCORE_WEIGHTS.emaLong;
  const label = "Long-term EMAs";
  const lines = [100, 200]
    .map((period) => ({ period, value: last(ema(dailyCloses, period)) }))
    .filter((l): l is { period: number; value: number } => finite(l.value));
  if (lines.length === 0) {
    return {
      component: {
        id: "emaLong", label, group: "technical", score: 0, weight, available: false,
        reading: "Not enough data",
        sentence: "There isn't enough daily history for the 100- and 200-day EMAs, so they're left out.",
      },
      sides: [],
    };
  }
  const sides = lines.map((l) => ({ period: l.period, side: price >= l.value ? ("above" as const) : ("below" as const) }));
  const score = sides.reduce((s, x) => s + (x.side === "above" ? 1 : -1), 0) / sides.length;
  const say = (withPrices: boolean) =>
    `Price is ${sides.map((x, i) => `${x.side} the ${x.period}-day EMA${withPrices ? ` (${fmtLevel(Math.round(lines[i].value))})` : ""}`).join(" and ")}${
      score > 0 ? ": the long-term trend is up." : score < 0 ? ": the long-term trend is down." : ": the long-term picture is split."
    }`;
  const reading = sides.map((x) => `${x.side === "above" ? "Above" : "Below"} ${x.period}D`).join(" · ");
  return {
    component: {
      id: "emaLong", label, group: "technical", score, weight, available: true,
      reading,
      sentence: say(true),
      publicReading: reading,
      publicSentence: say(false),
    },
    sides,
  };
}

/** Signed points of one group, on the 100-point scale of the available inputs. */
function groupPoints(components: SignalComponent[], group: SignalComponent["group"], scale: number) {
  const used = components.filter((c) => c.available && c.group === group);
  return {
    points: (used.reduce((s, c) => s + c.weight * c.score, 0) / scale) * 100,
    max: (used.reduce((s, c) => s + c.weight, 0) / scale) * 100,
  };
}

/**
 * The direction score from the components (rawTotal = their weighted average, −1…+1)
 * and the calendar discount. `lean` is the verdict's Buy/Sell threshold: below it, the
 * gauge says "neutral", exactly when the verdict says Hold.
 */
export function directionScore(
  components: SignalComponent[],
  rawTotal: number,
  calendar: { discount: number; event: { name: string; time: string } | null },
  lean: number,
): DirectionScore {
  const scale = components.filter((c) => c.available).reduce((s, c) => s + c.weight, 0) || 1;
  const tech = groupPoints(components, "technical", scale);
  const fund = groupPoints(components, "fundamental", scale);
  const total = rawTotal * (1 - calendar.discount);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    direction: Math.abs(total) < lean ? "neutral" : total > 0 ? "bullish" : "bearish",
    percent: Math.round(50 + 50 * Math.abs(total)),
    points: r1(total * 100),
    rawPoints: r1(rawTotal * 100),
    technicalPoints: r1(tech.points),
    fundamentalPoints: r1(fund.points),
    technicalMax: r1(tech.max),
    fundamentalMax: r1(fund.max),
    calendarDiscount: Math.round(calendar.discount * 1000) / 1000,
    calendarEvent: calendar.discount > 0 ? calendar.event : null,
    inputs: components.map((c) => ({
      id: c.id,
      points: c.available ? r1((c.weight * c.score * 100) / scale) : 0,
      maxPoints: c.available ? r1((c.weight * 100) / scale) : 0,
      available: c.available,
    })),
  };
}

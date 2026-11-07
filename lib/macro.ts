/**
 * Fundamental Drivers rows, built server-side by the signal engine from
 * the same macro snapshot it scores, so the panel and the verdict can't
 * disagree. Direction, effect on gold and explanation all come from data.
 */
import { fmtPct, fmtSigned } from "./format";
import type { DailyQuote } from "./market-api";
import type { MacroDriver, MarketSnapshot } from "./types";

export type DriverSource = "live" | "calendar" | "unavailable";

export type DisplayDriver = MacroDriver & {
  source: DriverSource;
  /** ISO time of the quote or event */
  asOf?: string;
};

/** Moves smaller than this count as flat (the engine's 0.1 neutral band: 0.1 × 0.5% and 0.1 × 8 bp). */
export const DXY_FLAT_PCT = 0.05;
export const YIELD_FLAT_BP = 0.8;

const unavailable = (base: Omit<MacroDriver, "value" | "change" | "effect" | "detail">, why: string): DisplayDriver => ({
  ...base,
  value: "—",
  change: "",
  effect: "mixed",
  detail: why,
  source: "unavailable",
});

export function dollarRow(q: DailyQuote | null, error?: string): DisplayDriver {
  const base = { id: "dxy", name: "US Dollar Index", weight: "high" } as const;
  if (!q) return unavailable(base, error ?? "No data from Yahoo Finance.");
  const pct = q.changePct;
  const moved = Math.abs(pct) >= DXY_FLAT_PCT;
  const rising = pct > 0;
  return {
    ...base,
    value: q.value.toFixed(2),
    change: fmtPct(pct),
    effect: !moved ? "mixed" : rising ? "weighs" : "supports",
    detail: !moved
      ? "The dollar is flat against the prior close, so it isn't pushing gold either way."
      : rising
        ? `The dollar is up ${Math.abs(pct).toFixed(2)}% on the prior close. A stronger dollar makes gold dearer for non-US buyers, which tends to weigh on price.`
        : `The dollar is down ${Math.abs(pct).toFixed(2)}% on the prior close. A weaker dollar makes gold cheaper for non-US buyers.`,
    source: "live",
    asOf: q.asOf,
  };
}

export function yieldRow(q: DailyQuote | null, error?: string): DisplayDriver {
  const base = { id: "yields", name: "US 10-year yield", weight: "high" } as const;
  if (!q) return unavailable(base, error ?? "No data from Yahoo Finance.");
  const bp = q.change * 100;
  const moved = Math.abs(bp) >= YIELD_FLAT_BP;
  const rising = bp > 0;
  const level = `${q.value.toFixed(2)}%`;
  return {
    ...base,
    value: level,
    change: `${fmtSigned(bp, 1)} bp`,
    effect: !moved ? "mixed" : rising ? "weighs" : "supports",
    detail: !moved
      ? `The 10-year yield is little changed at ${level}, so it's neutral for gold today.`
      : rising
        ? `The 10-year yield rose ${Math.abs(bp).toFixed(1)} bp to ${level}. Higher yields raise the cost of holding a metal that pays no interest.`
        : `The 10-year yield fell ${Math.abs(bp).toFixed(1)} bp to ${level}. Lower yields cut the cost of holding a metal that pays no interest.`,
    source: "live",
    asOf: q.asOf,
  };
}

/** The next scheduled release, and whether it falls inside the trade window. */
export function eventRow(event: MarketSnapshot["nextEvent"], inWindow: boolean): DisplayDriver {
  const base = { id: "event", name: event?.name ?? "Scheduled releases" } as const;
  if (!event) {
    return {
      ...base,
      value: "None listed",
      change: "",
      effect: "mixed",
      weight: "low",
      detail: "No payrolls or Fed decision is in the calendar ahead. Extend lib/signal/calendar.ts for the new year.",
      source: "calendar",
    };
  }
  const when = new Date(event.time);
  const day = when.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const time = `${String(when.getUTCHours()).padStart(2, "0")}:${String(when.getUTCMinutes()).padStart(2, "0")} UTC`;
  return {
    ...base,
    value: time,
    change: day,
    effect: "mixed",
    weight: event.riskWeight >= 0.75 ? "high" : "medium",
    detail: inWindow
      ? `Lands inside the trade window. Gold typically moves ${event.expectedMove} on the release, in either direction, so every risk score below includes it.`
      : `Outside the 48-hour trade window, so it doesn't add to today's risk scores. Gold typically moves ${event.expectedMove} on the release.`,
    source: "calendar",
    asOf: event.time,
  };
}

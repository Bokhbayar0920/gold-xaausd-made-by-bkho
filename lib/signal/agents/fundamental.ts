/**
 * Fundamental agent: does the macro picture support the trade, and is it
 * safer to wait for the entry zone than to enter now? How far it looks
 * depends on the trading mode (lib/signal/modes.ts):
 *
 *   Scalp      releases in the next 4 hours only. A scalp lives inside one
 *              session, so the day's dollar and yield moves are ignored.
 *   Day trade  releases in the next 24 hours, and today's change in the
 *              dollar (DXY) and the 10-year yield.
 *   Swing      releases in the next 5 days, and the 20-day trend of the
 *              dollar and the 10-year yield.
 *
 * The dollar and yields usually move against gold, so a falling dollar or
 * falling yields are a tailwind for a long and a headwind for a short.
 * Scheduled releases routinely move gold by half to most of a daily range,
 * often straight through nearby levels: the main reason to let price come to
 * the zone instead of entering ahead of the release.
 *
 * This agent explains; it doesn't change the score.
 */
import type { DailyQuote } from "../../market-api";
import type { ModeProfile } from "../modes";
import type { Direction, FundamentalAnalysis, FundamentalPoint } from "../../types";
import { upcomingEvents } from "../calendar";

/** Moves that count as full strength, per window. */
const FULL_STRENGTH = {
  day: { dxyPct: 0.5, yieldBp: 8 },
  "20d": { dxyPct: 2, yieldBp: 30 },
} as const;
/** Below this aligned strength (−1…+1) a move counts as flat. */
const NEUTRAL = 0.1;

/** A change over a window: % for the dollar, percentage points for the yield (as Yahoo quotes ^TNX). */
export interface MacroChange {
  changePct: number;
  change: number;
}

export interface FundamentalInput {
  direction: Direction;
  profile: ModeProfile["fundamental"];
  /** Today's quotes (day trade). */
  dxy: DailyQuote | null;
  us10y: DailyQuote | null;
  /** 20-day changes (swing). Missing series are left out. */
  trend?: { dxy: MacroChange | null; us10y: MacroChange | null };
  now: Date;
  /** Daily ATR, for the expected size of a release's move. */
  atrD: number;
}

const clamp = (x: number) => Math.min(1, Math.max(-1, x));

export function assessFundamentals(input: FundamentalInput): FundamentalAnalysis {
  const { profile } = input;
  const d = input.direction === "long" ? 1 : -1;
  const points: FundamentalPoint[] = [];

  // Timing: releases within the mode's horizon (or just out, still settling).
  const move = `$${Math.round(0.5 * input.atrD)}–${Math.round(0.9 * input.atrD)}`;
  const nowMs = input.now.getTime();
  const events = upcomingEvents(input.now, profile.eventHorizonHours * 3_600_000);
  for (const e of events) {
    const at = Date.parse(e.time);
    points.push(
      at <= nowMs
        ? { kind: "event-released", name: e.name, move }
        : { kind: "event-ahead", name: e.name, time: e.time, hoursAway: Math.max(1, Math.round((at - nowMs) / 3_600_000)), move },
    );
  }
  const eventAhead = events.some((e) => Date.parse(e.time) > nowMs);
  const base = { eventAhead, horizonHours: profile.eventHorizonHours };

  if (profile.macro === "ignore") {
    return { ...base, macro: "ignored", stance: "mixed", points };
  }

  // Direction: how strongly each series pushes in the trade's favour (−1…+1).
  const window = profile.macro === "trend" ? "20d" : "day";
  const full = FULL_STRENGTH[window];
  const dollar = profile.macro === "trend" ? (input.trend?.dxy ?? null) : input.dxy;
  const yields = profile.macro === "trend" ? (input.trend?.us10y ?? null) : input.us10y;
  const effect = (aligned: number) => (aligned >= NEUTRAL ? "tailwind" : aligned <= -NEUTRAL ? "headwind" : "flat");
  const aligned: number[] = [];
  if (dollar) {
    // A stronger dollar is bearish for gold.
    const a = -clamp(dollar.changePct / full.dxyPct) * d;
    aligned.push(a);
    points.push({ kind: "dollar", effect: effect(a), changePct: Math.round(dollar.changePct * 100) / 100, window });
  }
  if (yields) {
    const bp = yields.change * 100;
    const a = -clamp(bp / full.yieldBp) * d;
    aligned.push(a);
    points.push({ kind: "yields", effect: effect(a), changeBp: Math.round(bp * 10) / 10, window });
  }
  if (aligned.length === 0) points.push({ kind: "macro-unavailable" });

  const mean = aligned.length ? aligned.reduce((s, x) => s + x, 0) / aligned.length : 0;
  const stance = aligned.length === 0 ? "mixed" : mean >= NEUTRAL ? "supports" : mean <= -NEUTRAL ? "against" : "mixed";
  return { ...base, macro: profile.macro === "trend" ? "trend" : "daily", stance, points };
}

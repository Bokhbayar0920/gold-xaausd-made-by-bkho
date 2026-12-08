// Deep Research Engine: weekly-open timezone test for broker-clock bars (timestamps only: no price, no outcome, not a backtest).
// The pass rule below is documented in docs/research/deep-research-engine-architecture.md section 7 and was declared BEFORE the
// first run on the four extra symbols. Do not change it after seeing a result.
//
// research/src/tz-validation.mts is a script (not importable) and its XAUUSD-only expectation (22:00/23:00 UTC) must not be
// assumed for FX, so the US/EU calendars are restated here as an expectation independent of research/src/time.mts.
import { serverToUtc } from "../src/time.mts";
import type { DeepSeries } from "./gate.mts";

export const PASS_RULE = {
  minGapHours: 30,
  /** hStd - hDst must be exactly this many minutes: one fixed New York local open time. */
  shiftMinutes: 60,
  /** Share of weeks that must equal the modal open time within each US DST state. */
  minShareWithinState: 0.95,
  /** Share required in the US-DST/EU-standard regime, the only one separating the US from the EU calendar. */
  minShareDiscriminating: 0.9,
  /** Fewer discriminating weeks than this means INCONCLUSIVE, not pass. */
  minDiscriminatingWeeks: 20,
} as const;

const DAY = 86_400_000;
const nthSunday = (y: number, m: number, n: number) => {
  const t = Date.UTC(y, m - 1, 1);
  return t + ((7 - new Date(t).getUTCDay()) % 7) * DAY + (n - 1) * 7 * DAY;
};
const lastSunday = (y: number, m: number) => {
  const l = Date.UTC(y, m, 0);
  return l - new Date(l).getUTCDay() * DAY;
};
/** US DST: 2nd Sunday of March 02:00 local (07:00 UTC) to 1st Sunday of November 02:00 local (06:00 UTC). */
export const usDst = (ms: number) => {
  const y = new Date(ms).getUTCFullYear();
  return ms >= nthSunday(y, 3, 2) + 7 * 3600_000 && ms < nthSunday(y, 11, 1) + 6 * 3600_000;
};
/** EU DST: last Sunday of March to last Sunday of October, both 01:00 UTC. */
export const euDst = (ms: number) => {
  const y = new Date(ms).getUTCFullYear();
  return ms >= lastSunday(y, 3) + 3600_000 && ms < lastSunday(y, 10) + 3600_000;
};

export type Regime = "US-DST/EU-DST" | "US-DST/EU-std" | "US-std/EU-std" | "US-std/EU-DST";

export interface WeeklyOpen {
  weekOpenServer: string;
  observedUtc: string;
  /** Minutes after 00:00 UTC on the Sunday. */
  utcMinute: number;
  usDst: boolean;
  regime: Regime;
}

export const stamp = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
export const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/**
 * Weekly opens of a development-only H1 series: the first bar after a gap of >= 30 h whose converted UTC time is a Sunday.
 * Gaps are measured on the server clock, as in research/src/tz-validation.mts.
 */
export function weeklyOpens(s: DeepSeries): { opens: WeeklyOpen[]; notSunday: number } {
  const opens: WeeklyOpen[] = [];
  let notSunday = 0;
  for (let i = 1; i < s.candles.length; i++) {
    const serverNow = s.candles[i].time + s.offsetHours[i] * 3600;
    const serverPrev = s.candles[i - 1].time + s.offsetHours[i - 1] * 3600;
    if (serverNow - serverPrev < PASS_RULE.minGapHours * 3600) continue;
    const utc = serverToUtc(serverNow);
    const d = new Date(utc * 1000);
    if (d.getUTCDay() !== 0) {
      notSunday++;
      continue;
    }
    const us = usDst(utc * 1000);
    const eu = euDst(utc * 1000);
    opens.push({
      weekOpenServer: stamp(serverNow),
      observedUtc: stamp(utc),
      utcMinute: d.getUTCHours() * 60 + d.getUTCMinutes(),
      usDst: us,
      regime: `${us ? "US-DST" : "US-std"}/${eu ? "EU-DST" : "EU-std"}` as Regime,
    });
  }
  return { opens, notSunday };
}

export const mode = (xs: number[]): number | null => {
  const c = new Map<number, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  let best: number | null = null;
  let n = 0;
  for (const [k, v] of c) {
    if (v > n || (v === n && best !== null && k < best)) {
      best = k;
      n = v;
    }
  }
  return best;
};
export const share = (xs: number[], v: number | null) => (xs.length && v !== null ? xs.filter((x) => x === v).length / xs.length : 0);

export interface TzResult {
  weeklyOpens: number;
  notSundayInUtc: number;
  /** regime -> { "HH:MM": count } of observed UTC open times. */
  distribution: Record<string, Record<string, number>>;
  hDst: string | null;
  hStd: string | null;
  shiftMinutes: number | null;
  /** New York local open implied by each state (UTC minus 4 h in DST, minus 5 h otherwise). */
  newYorkLocal: { dst: string | null; std: string | null };
  shareDst: number;
  shareStd: number;
  discriminating: { regime: "US-DST/EU-std"; weeks: number; matchingHDst: number; share: number | null };
  exceptions: Array<{ weekOpenServer: string; observedUtc: string; regime: Regime; expectedUtc: string }>;
  verdict: "PASS" | "FAIL" | "INCONCLUSIVE";
  reasons: string[];
}

/** Applies the predeclared pass rule to the weekly opens of one symbol. */
export function evaluateWeeklyOpens(opens: WeeklyOpen[], notSunday = 0): TzResult {
  const dst = opens.filter((o) => o.usDst).map((o) => o.utcMinute);
  const std = opens.filter((o) => !o.usDst).map((o) => o.utcMinute);
  const mDst = mode(dst);
  const mStd = mode(std);
  const distribution: Record<string, Record<string, number>> = {};
  for (const o of opens) {
    const r = (distribution[o.regime] ??= {});
    r[hm(o.utcMinute)] = (r[hm(o.utcMinute)] ?? 0) + 1;
  }
  const disc = opens.filter((o) => o.regime === "US-DST/EU-std");
  const discMatch = mDst === null ? 0 : disc.filter((o) => o.utcMinute === mDst).length;
  const shareDisc = disc.length ? discMatch / disc.length : null;
  const shift = mDst !== null && mStd !== null ? mStd - mDst : null;
  const shareDst = share(dst, mDst);
  const shareStd = share(std, mStd);
  const reasons: string[] = [];
  let verdict: TzResult["verdict"] = "PASS";
  if (mDst === null || mStd === null) {
    verdict = "FAIL";
    reasons.push("no weekly opens in one of the US DST states");
  } else {
    if (shift !== PASS_RULE.shiftMinutes) {
      verdict = "FAIL";
      reasons.push(`modal open shifts by ${shift} min between US DST and standard time, not ${PASS_RULE.shiftMinutes}`);
    }
    if (shareDst < PASS_RULE.minShareWithinState) {
      verdict = "FAIL";
      reasons.push(`only ${(shareDst * 100).toFixed(1)}% of US-DST weeks equal the modal open (needs ${PASS_RULE.minShareWithinState * 100}%)`);
    }
    if (shareStd < PASS_RULE.minShareWithinState) {
      verdict = "FAIL";
      reasons.push(`only ${(shareStd * 100).toFixed(1)}% of US-standard weeks equal the modal open (needs ${PASS_RULE.minShareWithinState * 100}%)`);
    }
    if (disc.length < PASS_RULE.minDiscriminatingWeeks) {
      if (verdict === "PASS") verdict = "INCONCLUSIVE";
      reasons.push(`only ${disc.length} US-DST/EU-std weeks (needs ${PASS_RULE.minDiscriminatingWeeks})`);
    } else if ((shareDisc ?? 0) < PASS_RULE.minShareDiscriminating) {
      verdict = "FAIL";
      reasons.push(`only ${((shareDisc ?? 0) * 100).toFixed(1)}% of US-DST/EU-std weeks equal the modal open (needs ${PASS_RULE.minShareDiscriminating * 100}%)`);
    }
  }
  const exceptions = opens
    .filter((o) => (o.usDst ? mDst : mStd) !== null && o.utcMinute !== (o.usDst ? mDst : mStd))
    .map((o) => ({ weekOpenServer: o.weekOpenServer, observedUtc: o.observedUtc, regime: o.regime, expectedUtc: hm((o.usDst ? mDst : mStd) as number) }));
  return {
    weeklyOpens: opens.length,
    notSundayInUtc: notSunday,
    distribution,
    hDst: mDst === null ? null : hm(mDst),
    hStd: mStd === null ? null : hm(mStd),
    shiftMinutes: shift,
    newYorkLocal: { dst: mDst === null ? null : hm(((mDst - 240) % 1440 + 1440) % 1440), std: mStd === null ? null : hm(((mStd - 300) % 1440 + 1440) % 1440) },
    shareDst,
    shareStd,
    discriminating: { regime: "US-DST/EU-std", weeks: disc.length, matchingHDst: discMatch, share: shareDisc },
    exceptions,
    verdict,
    reasons,
  };
}

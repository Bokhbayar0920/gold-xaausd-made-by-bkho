// Deep Research Engine: Friday-close clock check for broker-clock bars (timestamps only: no price, no outcome, not a backtest).
// The rule below is declared in docs/research/deep-research-engine-architecture.md section 10 BEFORE the first run on EURUSD,
// GBPUSD and USDJPY. Do not change it after seeing a result. Run once.
import { serverToUtc } from "../src/time.mts";
import type { DeepSeries } from "./gate.mts";
import { euDst, hm, mode, share, stamp, usDst, type Regime } from "./tz.mts";

export const CLOSE_RULE = {
  minGapHours: 30,
  /** A close before this UTC minute (19:00) is an early (holiday) close: counted and listed, not part of the shares. */
  earlyCloseBeforeUtcMinute: 19 * 60,
  /** cStd - cDst must be exactly this many minutes: one fixed New York local close. */
  shiftMinutes: 60,
  minShareWithinState: 0.95,
  minShareDiscriminating: 0.9,
  minDiscriminatingWeeks: 20,
  /** Era in which the broker server follows the EU calendar (time.mts switches on 2020-07-01; the first EU transition is 2020-10-25). */
  eraStartUtc: Date.UTC(2020, 9, 1) / 1000,
  /** Share of era closes that must have the same server-clock bar-open HH:MM to call the close server-anchored. */
  minServerAnchoredShare: 0.95,
} as const;

export interface FridayClose {
  /** Server-clock stamp of the last H1 bar before the weekend gap (its open). */
  barOpenServer: string;
  serverHm: string;
  closeUtc: string;
  closeEpoch: number;
  /** Minutes after 00:00 UTC on the Friday. */
  utcMinute: number;
  usDst: boolean;
  regime: Regime;
  early: boolean;
}

/**
 * Last H1 bar before every gap of >= 30 h on the server clock (a gap needs a following bar, so the final bar of a development
 * series is never a close). The close instant is the bar open + 1 h; a close that is not on a UTC Friday is counted separately.
 */
export function fridayCloses(s: DeepSeries): { closes: FridayClose[]; notFriday: number } {
  const closes: FridayClose[] = [];
  let notFriday = 0;
  for (let i = 0; i + 1 < s.candles.length; i++) {
    const serverBar = s.candles[i].time + s.offsetHours[i] * 3600;
    const serverNext = s.candles[i + 1].time + s.offsetHours[i + 1] * 3600;
    if (serverNext - serverBar < CLOSE_RULE.minGapHours * 3600) continue;
    const closeServer = serverBar + 3600;
    const utc = serverToUtc(closeServer);
    const d = new Date(utc * 1000);
    if (d.getUTCDay() !== 5) {
      notFriday++;
      continue;
    }
    const us = usDst(utc * 1000);
    const eu = euDst(utc * 1000);
    const utcMinute = d.getUTCHours() * 60 + d.getUTCMinutes();
    closes.push({
      barOpenServer: stamp(serverBar),
      serverHm: stamp(serverBar).slice(11),
      closeUtc: stamp(utc),
      closeEpoch: utc,
      utcMinute,
      usDst: us,
      regime: `${us ? "US-DST" : "US-std"}/${eu ? "EU-DST" : "EU-std"}` as Regime,
      early: utcMinute < CLOSE_RULE.earlyCloseBeforeUtcMinute,
    });
  }
  return { closes, notFriday };
}

export type CloseVerdict = "PASS" | "FAIL" | "INCONCLUSIVE-SERVER-ANCHORED" | "INCONCLUSIVE-FEW-WEEKS";

export interface CloseResult {
  fridayCloses: number;
  notFridayInUtc: number;
  earlyCloses: number;
  earlyCloseList: string[];
  distribution: Record<string, Record<string, number>>;
  cDst: string | null;
  cStd: string | null;
  shiftMinutes: number | null;
  newYorkLocal: { dst: string | null; std: string | null };
  shareDst: number;
  shareStd: number;
  discriminating: { regime: "US-DST/EU-std"; weeks: number; matchingCDst: number; share: number | null };
  era: { closes: number; modalServerHm: string | null; serverAnchoredShare: number; byRegime: Record<string, Record<string, number>> };
  exceptions: Array<{ barOpenServer: string; closeUtc: string; regime: Regime; expectedUtc: string }>;
  verdict: CloseVerdict;
  reasons: string[];
}

const modeStr = (xs: string[]): string | null => {
  const c = new Map<string, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of c) if (v > n || (v === n && best !== null && k < best)) [best, n] = [k, v];
  return best;
};

/** Applies the predeclared Friday-close rule to the closes of one symbol. */
export function evaluateFridayCloses(all: FridayClose[], notFriday = 0): CloseResult {
  const closes = all.filter((c) => !c.early);
  const dst = closes.filter((c) => c.usDst).map((c) => c.utcMinute);
  const std = closes.filter((c) => !c.usDst).map((c) => c.utcMinute);
  const mDst = mode(dst);
  const mStd = mode(std);
  const distribution: Record<string, Record<string, number>> = {};
  for (const c of closes) {
    const r = (distribution[c.regime] ??= {});
    r[hm(c.utcMinute)] = (r[hm(c.utcMinute)] ?? 0) + 1;
  }
  const disc = closes.filter((c) => c.regime === "US-DST/EU-std");
  const discMatch = mDst === null ? 0 : disc.filter((c) => c.utcMinute === mDst).length;
  const shareDisc = disc.length ? discMatch / disc.length : null;
  const shift = mDst !== null && mStd !== null ? mStd - mDst : null;
  const shareDst = share(dst, mDst);
  const shareStd = share(std, mStd);

  const era = closes.filter((c) => c.closeEpoch >= CLOSE_RULE.eraStartUtc);
  const eraMode = modeStr(era.map((c) => c.serverHm));
  const eraShare = era.length && eraMode !== null ? era.filter((c) => c.serverHm === eraMode).length / era.length : 0;
  const byRegime: Record<string, Record<string, number>> = {};
  for (const c of era) {
    const r = (byRegime[c.regime] ??= {});
    r[c.serverHm] = (r[c.serverHm] ?? 0) + 1;
  }

  const reasons: string[] = [];
  const shiftOk = shift === CLOSE_RULE.shiftMinutes;
  const withinOk = shareDst >= CLOSE_RULE.minShareWithinState && shareStd >= CLOSE_RULE.minShareWithinState;
  const enoughDisc = disc.length >= CLOSE_RULE.minDiscriminatingWeeks;
  const discOk = enoughDisc && (shareDisc ?? 0) >= CLOSE_RULE.minShareDiscriminating;
  if (mDst === null || mStd === null) reasons.push("no Friday closes in one of the US DST states");
  else {
    if (!shiftOk) reasons.push(`modal close shifts by ${shift} min between US DST and standard time, not ${CLOSE_RULE.shiftMinutes}`);
    if (shareDst < CLOSE_RULE.minShareWithinState) reasons.push(`only ${(shareDst * 100).toFixed(1)}% of US-DST closes equal the modal close`);
    if (shareStd < CLOSE_RULE.minShareWithinState) reasons.push(`only ${(shareStd * 100).toFixed(1)}% of US-standard closes equal the modal close`);
  }
  if (!enoughDisc) reasons.push(`only ${disc.length} US-DST/EU-std closes (needs ${CLOSE_RULE.minDiscriminatingWeeks})`);
  else if (!discOk) reasons.push(`only ${((shareDisc ?? 0) * 100).toFixed(1)}% of US-DST/EU-std closes equal the modal close (needs ${CLOSE_RULE.minShareDiscriminating * 100}%)`);

  let verdict: CloseVerdict;
  if (mDst !== null && mStd !== null && shiftOk && withinOk && discOk) verdict = "PASS";
  else if (mDst !== null && mStd !== null && shiftOk && withinOk && !enoughDisc) verdict = "INCONCLUSIVE-FEW-WEEKS";
  else if (enoughDisc && !discOk && eraShare >= CLOSE_RULE.minServerAnchoredShare) {
    verdict = "INCONCLUSIVE-SERVER-ANCHORED";
    reasons.push(`${(eraShare * 100).toFixed(1)}% of ${era.length} closes since 2020-10 are at server ${eraMode} in every regime: the close follows the server clock`);
  } else verdict = "FAIL";

  const exceptions = closes
    .filter((c) => (c.usDst ? mDst : mStd) !== null && c.utcMinute !== (c.usDst ? mDst : mStd))
    .map((c) => ({ barOpenServer: c.barOpenServer, closeUtc: c.closeUtc, regime: c.regime, expectedUtc: hm((c.usDst ? mDst : mStd) as number) }));
  return {
    fridayCloses: closes.length,
    notFridayInUtc: notFriday,
    earlyCloses: all.length - closes.length,
    earlyCloseList: all.filter((c) => c.early).map((c) => c.closeUtc),
    distribution,
    cDst: mDst === null ? null : hm(mDst),
    cStd: mStd === null ? null : hm(mStd),
    shiftMinutes: shift,
    newYorkLocal: { dst: mDst === null ? null : hm((((mDst - 240) % 1440) + 1440) % 1440), std: mStd === null ? null : hm((((mStd - 300) % 1440) + 1440) % 1440) },
    shareDst,
    shareStd,
    discriminating: { regime: "US-DST/EU-std", weeks: disc.length, matchingCDst: discMatch, share: shareDisc },
    era: { closes: era.length, modalServerHm: eraMode, serverAnchoredShare: eraShare, byRegime },
    exceptions,
    verdict,
    reasons,
  };
}

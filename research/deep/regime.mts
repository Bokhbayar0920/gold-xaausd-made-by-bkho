// Deep Research Engine, module Market Regime (descriptive). Labels derived only from the bars (trend strength, volatility rank, session,
// spread) and the clock. News is "unknown", never "calm": the development data has no historical event calendar. Thresholds are the
// engine's existing ones restated as constants (not imported, not tuned): ADX 20/25 and the 0.5 ATR spread line from docs/STRATEGY_RULES.md.
import { num, type Prepared } from "./context.mts";
import { euDst, usDst } from "./tz.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const REGIME_CONSTANTS = {
  adxWeakBelow: 20,
  adxStrongAtOrAbove: 25,
  /** Trailing window (bars, including the current one) and minimum finite values for the volatility rank. */
  volatilityWindow: 500,
  volatilityMinValues: 100,
  /** Spread larger than this share of ATR is flagged (docs/STRATEGY_RULES.md, "Costs and liquidity": <= 0.5 ATR). */
  spreadToAtrFlag: 0.5,
  /** The calendar-disagreement caveat applies before this instant (2021-01-01): the Friday-close evidence is for the US-calendar era. */
  clockCaveatBeforeEpoch: Date.UTC(2021, 0, 1) / 1000,
} as const;

export const REGIME_CONVENTIONS: Convention[] = [
  { name: "ADX bands: below 20 range/weak, 20-25 developing, 25 and above strong", source: "docs/STRATEGY_RULES.md 'Trend vs range filter' (Lien ch. 8, Table 8.2; the vault's Lien notes cover ch. 8 pp. 91-100 only). Murphy ch. 9 and Wilder disagree on how often markets trend (a third to a half; about 30%): Moving Averages, Trend and Market Structure", tag: "Opinion · predictive claim", evidence: "none in the source", use: "descriptive label only" },
  { name: "Volatility percentile of ATR% (trailing 500 bars)", source: "engine-defined descriptive statistic; the vault's Volatility note (Harris ch. 20, cut off at 20.1.3) records no volatility measure", tag: "Interpretation", evidence: "none in the source", use: "descriptive label only" },
  { name: "Sessions in each centre's own local time (Tokyo 09-18 JST, London 08-17, New York 08-17)", source: "Market Sessions and Trading Hours; Lien ch. 1 and 5 give sessions in New York time and do not discuss daylight saving; the per-centre local times and their DST are this engine's restatement (Interpretation). Lien's data are FX, not gold", tag: "Opinion · descriptive", evidence: "none in the source", use: "descriptive label only" },
  { name: "Spread above 0.5 ATR", source: "docs/STRATEGY_RULES.md 'Costs and liquidity' (Harris on spreads as the price of immediacy); a restated live-engine constant", tag: "Opinion · descriptive", evidence: "none in the source", use: "restated live-engine constant" },
];

export type AdxBand = "range-or-weak" | "developing" | "strong";

export interface RegimeFacts {
  tf: string;
  trend: { adx14: number | null; band: AdxBand | null; diDirection: "+DI above -DI" | "-DI above +DI" | null };
  /** Share (0-100) of the trailing window's ATR% values at or below the current one; null until enough values exist. */
  volatilityPercentile: { value: number | null; window: number; values: number };
  /** Sessions of the bar's OPEN time, in each centre's local time with its own DST; null for bars that span sessions (period over 1 h). */
  session: { names: string[] | "off-hours" | null; londonLocalHour: number | null; newYorkLocalHour: number | null; usDst: boolean; euDst: boolean };
  spread: { recorded: boolean; value: number | null; toAtr: number | null; aboveHalfAtr: boolean | null };
  news: { status: "unknown"; reason: string };
  clock: { uncertainByUpTo1Hour: boolean; reason: string | null };
}

/** True where the US and EU DST calendars disagree, before 2021: the weeks where the Friday-close and weekly-open checks disagree. */
export function clockUncertain(epochSec: number): boolean {
  const ms = epochSec * 1000;
  return epochSec < REGIME_CONSTANTS.clockCaveatBeforeEpoch && usDst(ms) !== euDst(ms);
}

export function sessionsAt(epochSec: number): { names: string[] | "off-hours"; londonLocalHour: number; newYorkLocalHour: number; usDst: boolean; euDst: boolean } {
  const ms = epochSec * 1000;
  const us = usDst(ms);
  const eu = euDst(ms);
  const h = new Date(ms).getUTCHours() + new Date(ms).getUTCMinutes() / 60;
  const mod = (x: number) => ((x % 24) + 24) % 24;
  const lon = mod(h + (eu ? 1 : 0));
  const ny = mod(h - (us ? 4 : 5));
  const tokyo = mod(h + 9);
  const names: string[] = [];
  if (tokyo >= 9 && tokyo < 18) names.push("asia");
  if (lon >= 8 && lon < 17) names.push("london");
  if (ny >= 8 && ny < 17) names.push("newYork");
  return { names: names.length ? names : "off-hours", londonLocalHour: Math.floor(lon), newYorkLocalHour: Math.floor(ny), usDst: us, euDst: eu };
}

export function regimeAt(p: Prepared, i: number): ModuleResult<RegimeFacts> {
  const c = p.s.candles[i];
  const adx = p.adx14[i];
  const band: AdxBand | null = !Number.isFinite(adx) ? null : adx < REGIME_CONSTANTS.adxWeakBelow ? "range-or-weak" : adx < REGIME_CONSTANTS.adxStrongAtOrAbove ? "developing" : "strong";
  const di = Number.isFinite(adx) && adx >= REGIME_CONSTANTS.adxWeakBelow ? (p.plusDi14[i] > p.minusDi14[i] ? "+DI above -DI" : p.minusDi14[i] > p.plusDi14[i] ? "-DI above +DI" : null) : null;
  // trailing percentile rank: the window ends at bar i and never looks ahead
  const lo = Math.max(0, i - REGIME_CONSTANTS.volatilityWindow + 1);
  let n = 0;
  let le = 0;
  const cur = p.atrPct[i];
  for (let k = lo; k <= i; k++) {
    const v = p.atrPct[k];
    if (!Number.isFinite(v)) continue;
    n++;
    if (v <= cur) le++;
  }
  const volPct = Number.isFinite(cur) && n >= REGIME_CONSTANTS.volatilityMinValues ? (100 * le) / n : null;
  const intraday = p.periodSec <= 3600;
  const sess = sessionsAt(c.time);
  const sp = p.s.spreadUsd[i];
  const recorded = sp > 0;
  const toAtr = recorded && p.atr14[i] > 0 ? sp / p.atr14[i] : null;
  const clockBad = clockUncertain(c.time);
  const missing: string[] = [];
  if (band === null) missing.push("trend band: ADX needs 27 bars");
  if (volPct === null) missing.push("volatility percentile: fewer than 100 ATR values in the trailing window");
  if (!recorded) missing.push("spread: not recorded for this bar (0 means not recorded)");
  missing.push("news regime: no historical event calendar in the development data (unknown, not calm)");
  const facts: RegimeFacts = {
    tf: p.s.tf,
    trend: { adx14: num(adx, 4), band, diDirection: di },
    volatilityPercentile: { value: num(volPct, 2), window: REGIME_CONSTANTS.volatilityWindow, values: n },
    session: { names: intraday ? sess.names : null, londonLocalHour: intraday ? sess.londonLocalHour : null, newYorkLocalHour: intraday ? sess.newYorkLocalHour : null, usDst: sess.usDst, euDst: sess.euDst },
    spread: { recorded, value: recorded ? num(sp, 8) : null, toAtr: num(toAtr, 4), aboveHalfAtr: toAtr === null ? null : toAtr > REGIME_CONSTANTS.spreadToAtrFlag },
    news: { status: "unknown", reason: "no historical event calendar exists in the development data" },
    clock: { uncertainByUpTo1Hour: clockBad, reason: clockBad ? "the US and EU DST calendars disagree this week (before 2021): the Friday close and the Sunday open of the same weeks disagree about the clock (docs/research/deep-research-engine-architecture.md section 10)" : null },
  };
  return {
    module: "regime",
    asOfUtc: iso(c.time + p.periodSec),
    status: "partial", // the news regime is always unknown, so a regime result is never "ok"
    facts,
    missing,
    caveats: ["descriptive labels only; no label is tested against later prices", "session labels use the bar's open time; D1/H4/W1 bars span sessions and carry none"],
    conventions: REGIME_CONVENTIONS,
  };
}

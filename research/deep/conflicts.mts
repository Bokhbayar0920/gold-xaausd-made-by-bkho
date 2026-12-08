// Deep Research Engine, P4: data conflicts between modules and timeframes, by FIXED rules (docs/research/deep-research-engine-architecture.md
// section 14). A conflict is LISTED with the observations that disagree; it is never netted into a lean, a score or a verdict.
import type { IntermarketFacts } from "./intermarket.mts";
import type { RegimeFacts } from "./regime.mts";
import type { TechnicalFacts } from "./technical.mts";

export interface Conflict {
  id: "R1-adx-band-extremes" | "R2-di-direction" | "R3-price-vs-ema50" | "R4-swing-structure" | "R5-intermarket-window-sign" | "R6-session-on-uncertain-clock";
  rule: string;
  /** The disagreeing observations, by timeframe (or pair timeframe). */
  observed: Record<string, unknown>;
}

export interface ConflictInput {
  tfs: string[];
  technical: Record<string, TechnicalFacts | null>;
  regime: Record<string, RegimeFacts | null>;
  intermarket: Record<string, IntermarketFacts | null>;
}

const sign = (v: number | null | undefined): -1 | 0 | 1 | null => (v === null || v === undefined ? null : v > 0 ? 1 : v < 0 ? -1 : 0);

export function detectConflicts(inp: ConflictInput): Conflict[] {
  const out: Conflict[] = [];

  const bands: Record<string, string> = {};
  const dirs: Record<string, string> = {};
  const above: Record<string, number> = {};
  const structure: Record<string, string> = {};
  for (const tf of inp.tfs) {
    const r = inp.regime[tf];
    const t = inp.technical[tf];
    if (r?.trend.band) bands[tf] = r.trend.band;
    if (r?.trend.diDirection) dirs[tf] = r.trend.diDirection;
    const s = sign(t?.closeMinusEma50InAtr);
    if (t && s !== null && s !== 0) above[tf] = s;
    if (t && t.structure.highs && t.structure.lows) structure[tf] = `${t.structure.highs}+${t.structure.lows}`;
  }
  const vals = (o: Record<string, unknown>) => Object.values(o);
  if (vals(bands).includes("strong") && vals(bands).includes("range-or-weak")) out.push({ id: "R1-adx-band-extremes", rule: "the computed ADX bands include both strong and range-or-weak", observed: bands });
  if (new Set(vals(dirs)).size > 1) out.push({ id: "R2-di-direction", rule: "the +DI/-DI directions differ across timeframes", observed: dirs });
  if (new Set(vals(above)).size > 1) out.push({ id: "R3-price-vs-ema50", rule: "the sign of close minus EMA50 differs across timeframes", observed: above });
  if (vals(structure).includes("HH+HL") && vals(structure).includes("LH+LL")) out.push({ id: "R4-swing-structure", rule: "one timeframe shows higher highs with higher lows while another shows lower highs with lower lows", observed: structure });

  const inter: Record<string, { corr20: number; corr250: number }> = {};
  for (const [tf, m] of Object.entries(inp.intermarket)) {
    if (!m) continue;
    const c20 = m.correlations.find((c) => c.window === 20)?.corr;
    const c250 = m.correlations.find((c) => c.window === 250)?.corr;
    const a = sign(c20);
    const b = sign(c250);
    if (a !== null && b !== null && a !== 0 && b !== 0 && a !== b && c20 !== null && c20 !== undefined && c250 !== null && c250 !== undefined) inter[tf] = { corr20: c20, corr250: c250 };
  }
  if (Object.keys(inter).length) out.push({ id: "R5-intermarket-window-sign", rule: "the 20-bar and 250-bar correlations of a pair have opposite signs", observed: inter });

  const sess: Record<string, unknown> = {};
  for (const tf of inp.tfs) {
    const r = inp.regime[tf];
    if (r && r.session.names !== null && r.clock.uncertainByUpTo1Hour) sess[tf] = { session: r.session.names, clock: r.clock.reason };
  }
  if (Object.keys(sess).length) out.push({ id: "R6-session-on-uncertain-clock", rule: "a session label is given on a timeframe of one hour or less while the clock is uncertain by up to one hour", observed: sess });
  return out;
}

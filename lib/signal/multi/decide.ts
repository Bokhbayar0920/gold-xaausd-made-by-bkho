/**
 * The decision: from the current setups of every enabled module to one BUY / SELL / WAIT, without
 * adding scores together.
 *
 *   1. Route    a setup whose regime (its own chart, at its trigger) doesn't allow its strategy and
 *               variant is rejected (router.ts).
 *   2. Validate positive risk, spread, reward-to-risk before and after costs, news window,
 *               high-volatility filters, range location (validate.ts).
 *   3. Same     setups on the same chart and side whose triggers are within 3 bars of each other are
 *      move     ONE market move: the highest-priority strategy's setup stands for it, the others
 *               become its supporting confirmations, never independent votes.
 *   4. Quality  each remaining setup gets an ordinal tier from explicit criteria (not a score):
 *               A  its regime reading is at least "medium" confidence AND it trades WITH the regime
 *                  (the trend's / breakout's / reversal's direction, or from a range edge, ≤ 20% in)
 *                  AND it has 3+ distinct confirmations AND net reward-to-risk ≥ 2;
 *               B  2+ distinct confirmations;
 *               C  the rest.
 *   5. Choose   one side only: its best setup — quality tier, then the highest timeframe, then the
 *               most recent trigger, then strategy priority.
 *               Both sides (a conflict): the factors are compared side by side (timeframe, regime
 *               direction, quality, entry location, R:R, confirmations). One side wins only when it
 *               is clearly better and the other side has nothing to set against it:
 *                 a) a strictly higher chart whose regime runs in its direction, with nothing on the
 *                    losing side on that chart or higher; or
 *                 b) on the same chart, tier A against tier C, with its regime running its way.
 *               Otherwise WAIT: the conflict can't be resolved reliably.
 *   6. Guard    when the engine's own recent signals hit the daily-loss or losing-streak limit
 *               (evaluate.ts / book.ts), the decision is WAIT whatever the setups say.
 *   7. Support  other valid setups on the chosen side add their (distinct) confirmations.
 */
import { MODULES } from "./config";
import { routeRejection, TF_RANK } from "./router";
import type { GuardState, MultiDecision, Rejection, StrategyId, StrategySetup } from "./types";
import { validateSetup } from "./validate";
import { VALIDATION } from "./config";
import { TIMEFRAME_SECONDS } from "../../candles";

/** Which setup stands for a shared market move: the engine with the strictest, longest-tested rules first. */
export const STRATEGY_PRIORITY: Record<StrategyId, number> = {
  "strict-trend": 6,
  "asian-range": 5,
  "volatility-expansion": 4,
  fvg: 3,
  "liquidity-sweep": 2,
  "mean-reversion": 1,
};

type Tier = "A" | "B" | "C";
const TIER_RANK: Record<Tier, number> = { A: 3, B: 2, C: 1 };

/** Whether the setup trades with its regime: the regime's direction, or from a range's edge. */
export function withRegime(s: StrategySetup): boolean {
  const want = s.side === "long" ? 1 : -1;
  if (s.regime === "trending" || s.regime === "reversal") return s.regimeDir === want;
  if (s.regime === "breakout") return s.regimeDir === want || s.regimeDir === 0;
  if (s.regime === "ranging") return s.rangePosition !== undefined && s.rangePosition <= 0.2;
  return false;
}

const distinct = (s: StrategySetup) => new Set(s.confirmations.map((c) => c.key)).size;

export function qualityTier(s: StrategySetup): { tier: Tier; notes: string[] } {
  const notes: string[] = [];
  const conf = s.regimeConfidence ?? "low";
  const aligned = withRegime(s);
  const n = distinct(s);
  notes.push(`regime ${s.regime} (${conf} confidence)${aligned ? ", trading with it" : ""}`);
  notes.push(`${n} distinct confirmation${n === 1 ? "" : "s"}`);
  notes.push(`net R:R ${s.netRewardToRisk.toFixed(2)}`);
  if (s.rangePosition !== undefined) notes.push(`entry ${Math.round(s.rangePosition * 100)}% into the range`);
  if (conf !== "low" && aligned && n >= 3 && s.netRewardToRisk >= 2) return { tier: "A", notes };
  if (n >= 2) return { tier: "B", notes };
  return { tier: "C", notes };
}

const rankKey = (s: StrategySetup) => ({ q: TIER_RANK[qualityTier(s).tier], tf: TF_RANK[s.tf], t: s.triggerBarTime + TIMEFRAME_SECONDS[s.tf], p: STRATEGY_PRIORITY[s.strategy] });

/** Best first: quality tier, timeframe, recency, strategy priority. */
export const better = (a: StrategySetup, b: StrategySetup) => {
  const x = rankKey(a);
  const y = rankKey(b);
  return y.q - x.q || y.tf - x.tf || y.t - x.t || y.p - x.p;
};

function factors(s: StrategySetup): string {
  const q = qualityTier(s);
  return `${s.direction} ${s.name} ${s.tf}: tier ${q.tier}, ${s.regime}${withRegime(s) ? " (with the regime)" : ""}, R:R ${s.rewardToRisk.toFixed(2)}, ${distinct(s)} confirmations${
    s.rangePosition !== undefined ? `, ${Math.round(s.rangePosition * 100)}% into the range` : ""
  }`;
}

export interface DecideOptions {
  /** The engine's loss guard: when blocked, the verdict is WAIT. */
  guard?: GuardState | null;
}

export function decide(setups: StrategySetup[], spread: number, opts: DecideOptions = {}): MultiDecision {
  const rejected: Rejection[] = [];
  const reasons: string[] = [];
  const seen = new Set<string>();
  const valid: StrategySetup[] = [];

  for (const s of setups) {
    if (seen.has(s.id)) continue; // the same setup reported twice (a chart shared by two scans)
    seen.add(s.id);
    if (!MODULES[s.strategy].enabled) continue;
    const route = routeRejection(s);
    if (route) {
      rejected.push({ setup: s, reasons: [route] });
      continue;
    }
    const problems = validateSetup(s, spread);
    if (problems.length) {
      rejected.push({ setup: s, reasons: problems });
      continue;
    }
    valid.push(s);
  }

  // 3. One market move, one setup.
  const leaders: StrategySetup[] = [];
  const followers = new Map<string, StrategySetup[]>();
  const byStrength = [...valid].sort((a, b) => STRATEGY_PRIORITY[b.strategy] - STRATEGY_PRIORITY[a.strategy] || a.triggerBarTime - b.triggerBarTime);
  for (const s of byStrength) {
    const period = TIMEFRAME_SECONDS[s.tf];
    const lead = leaders.find(
      (l) => l.tf === s.tf && l.side === s.side && Math.abs(l.triggerBarTime - s.triggerBarTime) <= VALIDATION.sameMoveBars * period,
    );
    if (lead) {
      followers.set(lead.id, [...(followers.get(lead.id) ?? []), s]);
      rejected.push({ setup: s, reasons: [`The same market move as ${lead.name} on ${lead.tf}: counted once, as its confirmation.`] });
    } else leaders.push(s);
  }

  const buys = leaders.filter((s) => s.side === "long").sort(better);
  const sells = leaders.filter((s) => s.side === "short").sort(better);
  let selected: StrategySetup | null = null;
  let conflicts: MultiDecision["conflicts"] = null;

  if (!buys.length && !sells.length) {
    reasons.push(valid.length === 0 && rejected.length === 0 ? "No strategy has a current setup." : "No setup passed routing and validation.");
  } else if (!buys.length || !sells.length) {
    selected = (buys[0] ?? sells[0])!;
    reasons.push(`${selected.name} (${selected.variant}) on ${selected.tf} in ${selected.regime === "unclear" ? "an" : "a"} ${selected.regime} market.`);
  } else {
    const b = buys[0];
    const s = sells[0];
    const [hi, lo, loSide] = TF_RANK[b.tf] >= TF_RANK[s.tf] ? [b, s, sells] : [s, b, buys];
    const loTop = Math.max(...loSide.map((x) => TF_RANK[x.tf]));
    const sideBy = `BUY: ${factors(b)}. SELL: ${factors(s)}.`;
    let winner: StrategySetup | null = null;
    let why = "";
    const runsItsWay = (x: StrategySetup) => (x.regime === "trending" || x.regime === "reversal" || x.regime === "breakout") && x.regimeDir === (x.side === "long" ? 1 : -1);
    if (TF_RANK[hi.tf] > loTop && runsItsWay(hi)) {
      winner = hi;
      why = `${hi.tf} is a higher chart whose ${hi.regime} regime runs ${hi.side === "long" ? "up" : "down"}; the opposing setups are on lower charts.`;
    } else if (b.tf === s.tf) {
      const qb = qualityTier(b).tier;
      const qs = qualityTier(s).tier;
      if (qb === "A" && qs === "C" && runsItsWay(b)) {
        winner = b;
        why = `Same chart: the BUY is tier A with its regime, the SELL only tier C.`;
      } else if (qs === "A" && qb === "C" && runsItsWay(s)) {
        winner = s;
        why = `Same chart: the SELL is tier A with its regime, the BUY only tier C.`;
      }
    }
    void lo;
    conflicts = {
      buy: buys.map((x) => x.id),
      sell: sells.map((x) => x.id),
      resolution: winner ? `Resolved for ${winner.direction}: ${why} ${sideBy}` : `Unresolved: neither side is clearly better. ${sideBy} Waiting.`,
    };
    if (winner) {
      selected = winner;
      reasons.push(`${winner.name} on ${winner.tf} outranks the opposing setups.`);
    } else reasons.push("Conflicting BUY and SELL setups: waiting.");
  }

  let supporting: StrategySetup[] = [];
  let quality: MultiDecision["quality"] = null;
  if (selected) {
    const same = leaders.filter((s) => s.side === selected!.side && s.id !== selected!.id);
    supporting = [...(followers.get(selected.id) ?? []), ...same];
    // Distinct evidence only: a confirmation key already on the selected setup doesn't count again.
    const keys = new Set(selected.confirmations.map((c) => c.key));
    const extra = supporting.flatMap((s) => s.confirmations.filter((c) => !keys.has(c.key) && keys.add(c.key)).map((c) => ({ ...c, fromStrategy: s.strategy })));
    selected = { ...selected, confirmations: [...selected.confirmations, ...extra] };
    quality = qualityTier(selected);
    if (supporting.length) reasons.push(`Supported by ${[...new Set(supporting.map((s) => s.name))].join(", ")}.`);
  }

  // 6. The engine's own loss guard overrides everything.
  if (opts.guard?.blocked) {
    reasons.unshift(`Risk guard: ${opts.guard.reason ?? "new signals paused"}.`);
    return { verdict: "WAIT", selected: null, supporting: [], signals: [], rejected, conflicts, reasons, quality: null };
  }

  return {
    verdict: selected ? selected.direction : "WAIT",
    selected,
    supporting,
    signals: conflicts && !selected ? [] : leaders.filter((s) => !selected || s.side === selected.side),
    rejected,
    conflicts,
    reasons,
    quality,
  };
}

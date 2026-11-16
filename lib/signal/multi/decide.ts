/**
 * The decision: from the current setups of every enabled module to one BUY / SELL / WAIT, without
 * adding scores together.
 *
 *   1. Route    a setup whose regime (its own chart, at its trigger) doesn't allow its strategy and
 *               variant is rejected (router.ts).
 *   2. Validate positive risk, spread, reward-to-risk before and after costs, news window,
 *               high-volatility filters (validate.ts).
 *   3. Same     setups on the same chart and side whose triggers are within 3 bars of each other are
 *      move     ONE market move: the highest-priority strategy's setup stands for it, the others
 *               become its supporting confirmations, never independent votes.
 *   4. Choose   one side only: its best setup — the highest timeframe, then the most recent trigger,
 *               then strategy priority (the Strict Trend engine's own highest-timeframe-then-recency
 *               rule, extended).
 *               both sides (a conflict): the higher-timeframe side wins only if it is on a strictly
 *               higher chart, that chart is TRENDING in its direction, and nothing on the losing
 *               side is on that chart or higher. Otherwise WAIT: the conflict can't be resolved
 *               reliably.
 *   5. Support  other valid setups on the chosen side add their (distinct) confirmations.
 */
import { MODULES } from "./config";
import { routeRejection, TF_RANK } from "./router";
import type { MultiDecision, Rejection, StrategyId, StrategySetup } from "./types";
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

const better = (a: StrategySetup, b: StrategySetup) =>
  TF_RANK[b.tf] - TF_RANK[a.tf] || b.triggerBarTime + TIMEFRAME_SECONDS[b.tf] - (a.triggerBarTime + TIMEFRAME_SECONDS[a.tf]) || STRATEGY_PRIORITY[b.strategy] - STRATEGY_PRIORITY[a.strategy];

export function decide(setups: StrategySetup[], spread: number): MultiDecision {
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
    reasons.push(`${selected.name} (${selected.variant}) on ${selected.tf} in a ${selected.regime} market.`);
  } else {
    const [hi, lo] = TF_RANK[buys[0].tf] >= TF_RANK[sells[0].tf] ? [buys[0], sells] : [sells[0], buys];
    const loTop = Math.max(...lo.map((s) => TF_RANK[s.tf]));
    const trendBacked = hi.regime === "trending" && hi.regimeDir === (hi.side === "long" ? 1 : -1);
    if (TF_RANK[hi.tf] > loTop && trendBacked) {
      selected = hi;
      conflicts = {
        buy: buys.map((s) => s.id),
        sell: sells.map((s) => s.id),
        resolution: `Resolved for ${hi.direction}: ${hi.tf} is a higher chart trending ${hi.side === "long" ? "up" : "down"}; the opposing setups are on lower charts.`,
      };
      reasons.push(`${hi.name} on ${hi.tf} outranks the opposing lower-timeframe setups.`);
    } else {
      conflicts = {
        buy: buys.map((s) => s.id),
        sell: sells.map((s) => s.id),
        resolution: "Unresolved: BUY and SELL setups with no clearly higher, trending timeframe on one side. Waiting.",
      };
      reasons.push("Conflicting BUY and SELL setups: waiting.");
    }
  }

  let supporting: StrategySetup[] = [];
  if (selected) {
    const same = leaders.filter((s) => s.side === selected!.side && s.id !== selected!.id);
    supporting = [...(followers.get(selected.id) ?? []), ...same];
    // Distinct evidence only: a confirmation key already on the selected setup doesn't count again.
    const keys = new Set(selected.confirmations.map((c) => c.key));
    const extra = supporting.flatMap((s) => s.confirmations.filter((c) => !keys.has(c.key) && keys.add(c.key)).map((c) => ({ ...c, fromStrategy: s.strategy })));
    selected = { ...selected, confirmations: [...selected.confirmations, ...extra] };
    if (supporting.length) reasons.push(`Supported by ${[...new Set(supporting.map((s) => s.name))].join(", ")}.`);
  }

  return {
    verdict: selected ? selected.direction : "WAIT",
    selected,
    supporting,
    signals: conflicts && !selected ? [] : leaders.filter((s) => !selected || s.side === selected.side),
    rejected,
    conflicts,
    reasons,
  };
}

/**
 * Risk engine. Pure functions, so they run on every price tick and can
 * move server-side unchanged.
 *
 * Odds model: for a price with no drift, the chance of reaching a target
 * `b` away before a stop `a` away is a / (a + b), and the trade's
 * expected value is exactly zero. The signal adds a capped `edge` to those
 * odds, so any positive expected value comes from the evidence, never
 * from the geometry of the levels.
 */
import type { RiskLevel, ScenarioModel } from "./types";

/** One standard XAU/USD lot is 100 troy ounces. */
export const OZ_PER_LOT = 100;

export interface RiskFactor {
  label: string;
  points: number;
  max: number;
}

export interface ScenarioResult {
  valid: boolean;
  direction: ScenarioModel["direction"];
  entry: number;
  stop: number;
  targets: [number, number];
  riskPerOz: number;
  rewardPerOz: [number, number];
  /** Reward-to-risk for each target, e.g. 2.1 means 2.1 : 1. */
  rr: [number, number];
  stopPct: number;
  winProbability: number;
  /** Odds with no edge: stop distance / (stop + target 1 distance). */
  baselineProbability: number;
  /** Expected result in R (multiples of the amount risked), using target 1. */
  expectedR: number;
  typicalAdverseMove: number;
  noStopLossPerOz: number;
  noStopLevel: number;
  noStopLabel: string;
  riskScore: number;
  riskLevel: RiskLevel;
  factors: RiskFactor[];
}

interface RiskContext {
  dailyAtr: number;
  /** 0–1 weight of the next scheduled event. */
  eventRisk: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * How far 3 in 4 winning trades dip before reaching target 1, under the
 * same no-drift model. For a winner, P(dip ≥ x) = b(a − x) / (a(x + b))
 * with stop distance a and target distance b; this solves P = 0.25.
 */
export function winnerDip75(a: number, b: number): number {
  return (0.75 * a * b) / (b + 0.25 * a);
}

/** Hours a scheduled release keeps counting toward risk: the trade's horizon. */
export const EVENT_HORIZON_HOURS = 48;

/**
 * Event risk for a position opened at `now`: the event's weight if it lands
 * inside the horizon (or was released under 30 minutes ago), else 0.
 */
export function eventRiskAt(event: { time: string; riskWeight: number } | null, now: number): number {
  if (!event) return 0;
  const dt = Date.parse(event.time) - now;
  return dt >= -30 * 60_000 && dt <= EVENT_HORIZON_HOURS * 3_600_000 ? event.riskWeight : 0;
}

export function riskLevelFor(score: number): RiskLevel {
  if (score < 30) return "low";
  if (score < 50) return "medium";
  if (score < 70) return "high";
  return "extreme";
}

/**
 * Score a trade opened at `entry`. The 0–100 score is the sum of four
 * capped factors, so the breakdown can be shown to the user verbatim.
 */
export function evaluateScenario(
  entry: number,
  model: ScenarioModel,
  ctx: RiskContext,
): ScenarioResult {
  const sign = model.direction === "long" ? 1 : -1;
  const riskPerOz = (entry - model.stop) * sign;
  const rewardPerOz: [number, number] = [
    (model.targets[0] - entry) * sign,
    (model.targets[1] - entry) * sign,
  ];

  // Price is already past the stop or the first target: the trade no longer exists.
  const valid = riskPerOz > 0 && rewardPerOz[0] > 0;
  const safeRisk = Math.max(riskPerOz, 0.01);

  const rr: [number, number] = [rewardPerOz[0] / safeRisk, rewardPerOz[1] / safeRisk];
  const reward1 = Math.max(rewardPerOz[0], 0.01);
  const baseline = safeRisk / (safeRisk + reward1);
  const p = Math.min(0.97, Math.max(0.03, baseline + model.edge));
  const expectedR = p * rr[0] - (1 - p);

  const factors: RiskFactor[] = [
    { label: "Odds of being stopped out", points: (1 - p) * 45, max: 45 },
    { label: "Thin payoff (target 1 under 2:1)", points: clamp01((2 - rr[0]) / 2) * 25, max: 25 },
    { label: "Stop distance vs. daily range", points: clamp01(riskPerOz / (1.5 * ctx.dailyAtr)) * 10, max: 10 },
    { label: "Scheduled event before resolution", points: ctx.eventRisk * 20, max: 20 },
  ];
  const riskScore = valid ? Math.round(factors.reduce((s, f) => s + f.points, 0)) : 100;

  return {
    valid,
    direction: model.direction,
    entry,
    stop: model.stop,
    targets: model.targets,
    riskPerOz,
    rewardPerOz,
    rr,
    stopPct: (riskPerOz / entry) * 100,
    winProbability: p,
    baselineProbability: baseline,
    expectedR,
    typicalAdverseMove: winnerDip75(safeRisk, reward1),
    noStopLossPerOz: Math.abs(entry - model.noStopLevel.price),
    noStopLevel: model.noStopLevel.price,
    noStopLabel: model.noStopLevel.label,
    riskScore,
    riskLevel: riskLevelFor(riskScore),
    factors,
  };
}

export type PlanStatus = "watching" | "waiting" | "in-zone" | "past-zone" | "invalidated" | "target-hit";

/** Where the live price sits relative to the plan's levels, for either direction. */
export function planStatus(
  price: number,
  plan: {
    recommendation: string;
    direction: "long" | "short";
    entryZone: { low: number; high: number };
    stopLoss: number;
    takeProfit: [number, number];
  },
): PlanStatus {
  if (plan.recommendation === "hold") return "watching";
  const d = plan.direction === "long" ? 1 : -1;
  // Measure everything as distance in the trade's favour.
  const fav = (level: number) => (price - level) * d;
  if (fav(plan.stopLoss) <= 0) return "invalidated";
  if (fav(plan.takeProfit[0]) >= 0) return "target-hit";
  const nearEdge = d > 0 ? plan.entryZone.high : plan.entryZone.low;
  const farEdge = d > 0 ? plan.entryZone.low : plan.entryZone.high;
  if (fav(nearEdge) > 0) return "waiting";
  if (fav(farEdge) >= 0) return "in-zone";
  return "past-zone";
}

/**
 * Validation of every setup before the decision. A setup is rejected (with the reasons) when:
 *   - a price isn't a finite number, or the stop / target sit on the wrong side of the entry;
 *   - the risk isn't positive;
 *   - the spread is more than 15% of the risk (10% in high volatility): costs would eat the edge;
 *   - reward-to-risk after the spread is under its strategy's floor (2:1 by default, like the Strict
 *     Trend engine and the alerts), or under 1.5:1 after commission and slippage too
 *     (2.5:1 in high volatility);
 *   - it triggered within 30 minutes before / 15 after a high-impact release (intraday charts);
 *   - high volatility: the trigger bar is larger than 2.5 ATR (a shock candle is not an entry);
 *   - in a RANGING market, the entry is more than 35% of the way across the range from the edge it
 *     trades from (no edge in the middle of a range);
 *   - (OPTIMIZATION) a trend / breakout / continuation signal on a chart up to 1H triggered in the Asian
 *     session, or one against the daily 50-EMA slope.
 */
import { releaseWindowAt } from "../calendar";
import { ASIAN_CONFIG, COSTS, HIGH_VOL_FILTERS, MODULES, OPTIMIZATION, RANGE_LOCATION, VALIDATION } from "./config";
import { inSession } from "./sessions";
import type { StrategySetup } from "./types";

/** Reward-to-risk floor after commission and slippage (outside high volatility). */
export const MIN_NET_RR = 1.5;

const INTRADAY = new Set<string>(["1m", "5m", "15m", "30m", "1H"]);

export function validateSetup(s: StrategySetup, spread: number): string[] {
  const out: string[] = [];
  const nums = [s.entry, s.stopLoss, s.takeProfit, s.risk, s.rewardToRisk, s.netRewardToRisk];
  if (!nums.every(Number.isFinite)) return ["A price or ratio isn't a number."];
  const long = s.side === "long";
  if (!(s.risk > 0) || (long ? s.stopLoss >= s.entry : s.stopLoss <= s.entry)) out.push("No positive risk: the stop isn't beyond the entry.");
  if (long ? s.takeProfit <= s.entry : s.takeProfit >= s.entry) out.push("The target isn't on the profit side of the entry.");
  const highVol = s.regime === "high-volatility";
  const spreadShare = highVol ? HIGH_VOL_FILTERS.maxSpreadRiskShare : VALIDATION.maxSpreadRiskShare;
  if (s.risk > 0 && spread > spreadShare * s.risk) out.push(`Spread $${spread.toFixed(2)} is over ${Math.round(spreadShare * 100)}% of the $${s.risk.toFixed(2)} risk.`);
  const minRR = MODULES[s.strategy].minRewardToRisk;
  if (s.rewardToRisk < minRR) out.push(`Reward-to-risk ${s.rewardToRisk.toFixed(2)} is under ${minRR}:1.`);
  const minNet = highVol ? HIGH_VOL_FILTERS.minNetRewardToRisk : MIN_NET_RR;
  if (s.netRewardToRisk < minNet) {
    out.push(`After $${(COSTS.commission + COSTS.slippage).toFixed(2)} commission and slippage, reward-to-risk is ${s.netRewardToRisk.toFixed(2)} (under ${minNet}:1).`);
  }
  if (INTRADAY.has(s.tf)) {
    const event = releaseWindowAt(Date.parse(s.triggeredAt), VALIDATION.newsBeforeMin, VALIDATION.newsAfterMin);
    if (event) out.push(`Triggered inside the ${event.name} news window.`);
  }
  if (s.regime === "ranging" && s.rangePosition !== undefined && s.rangePosition > RANGE_LOCATION.maxPosition) {
    out.push(
      `Entry ${Math.round(s.rangePosition * 100)}% of the way across the range from its ${s.side === "long" ? "support" : "resistance"}: range trades start near an edge (≤ ${Math.round(RANGE_LOCATION.maxPosition * 100)}%), not in the middle.`,
    );
  }
  const trendLike = s.variant !== "reversal";
  if (OPTIMIZATION.asiaTrendBlock && trendLike && INTRADAY.has(s.tf) && inSession(s.triggerBarTime, ASIAN_CONFIG.asia)) {
    out.push("Asian session (00:00–07:00 UTC): thin, range-bound trading; trend and breakout signals are not taken.");
  }
  if (OPTIMIZATION.dailyAlignment && trendLike && s.dailyDir !== undefined && s.dailyDir === (s.side === "long" ? -1 : 1)) {
    out.push(`Against the daily trend (daily 50-EMA sloping ${s.dailyDir > 0 ? "up" : "down"}).`);
  }
  if (highVol && s.atr > 0 && s.triggerBarRange > HIGH_VOL_FILTERS.maxTriggerBarAtr * s.atr) {
    out.push(`High volatility: the trigger bar is ${(s.triggerBarRange / s.atr).toFixed(1)} ATR (over ${HIGH_VOL_FILTERS.maxTriggerBarAtr}); a large candle isn't an entry.`);
  }
  return out;
}

/**
 * Account performance from MT5 deal history. Pure: the route passes in the
 * bridge's deals, so this is testable without a terminal.
 *
 *   trades         closing deals (out, in/out, out-by) on the allowed symbols;
 *                  a partial close counts as one
 *   win / loss     the closing deal's result after swap, commission and fees;
 *                  break-even deals count as trades but neither win nor lose
 *   profit factor  gross profit / gross loss over those deals
 *   max drawdown   largest peak-to-trough fall of the whole account balance in
 *                  the window, in %. Deposits and withdrawals move the peak
 *                  with the balance, so they're neither gains nor losses.
 *                  Broker credit doesn't move the balance and is ignored.
 */
import type { BridgeDeal } from "../server/mt5-bridge";

export interface Performance {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number | null;
  grossProfit: number;
  grossLoss: number;
  netProfit: number;
  profitFactor: number | null;
  maxDrawdownPercent: number;
}

const CLOSING = new Set<BridgeDeal["entry"]>(["out", "inout", "out_by"]);
const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;

/** Deals must be in time order (the bridge sorts them). `balanceNow` is the account balance now. */
export function computePerformance(history: BridgeDeal[], balanceNow: number, symbols: ReadonlySet<string>): Performance {
  const deals = history.filter((d) => d.kind !== "credit");
  let wins = 0;
  let losses = 0;
  let trades = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  for (const d of deals) {
    if (d.kind !== "trade" || !symbols.has(d.symbol) || !CLOSING.has(d.entry)) continue;
    trades++;
    if (d.amount > 0) {
      wins++;
      grossProfit += d.amount;
    } else if (d.amount < 0) {
      losses++;
      grossLoss -= d.amount;
    }
  }
  // Net includes what's charged on opening deals (commission), not only the closes.
  const netProfit = deals
    .filter((d) => d.kind === "trade" && symbols.has(d.symbol))
    .reduce((sum, d) => sum + d.amount, 0);

  // Walk the balance forward from what it must have been at the start of the window.
  let balance = balanceNow - deals.reduce((sum, d) => sum + d.amount, 0);
  let peak = balance;
  let maxDd = 0;
  for (const d of deals) {
    balance += d.amount;
    if (d.kind === "balance") peak += d.amount;
    peak = Math.max(peak, balance);
    if (peak > 0) maxDd = Math.max(maxDd, (peak - balance) / peak);
  }

  const decided = wins + losses;
  return {
    totalTrades: trades,
    wins,
    losses,
    winRate: decided > 0 ? round((wins / decided) * 100, 1) : null,
    grossProfit: round(grossProfit),
    grossLoss: round(grossLoss),
    netProfit: round(netProfit),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : null,
    maxDrawdownPercent: round(maxDd * 100),
  };
}

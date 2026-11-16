/**
 * Which multi-strategy modules run and alert, from the configuration (lib/signal/multi/config.ts)
 * with environment overrides, so a strategy can be switched without a code change:
 *
 *   STRATEGIES_DISABLED=fvg,mean-reversion     switch modules off (not scanned, not shown)
 *   STRATEGY_ALERTS=fvg,asian-range            send these modules' validated setups as alerts
 *   MULTI_LIVE=1                               label the multi-strategy panel "Live" (the headline verdict
 *                                              stays the Strict Trend engine's)
 *
 * Server-only. Unknown names are ignored. The Strict Trend engine's own alerts are unaffected
 * (they go through the existing path); "strict-trend" in STRATEGY_ALERTS is ignored for that reason.
 */
import "server-only";
import { DEFAULT_FLAGS, type ModuleFlags } from "../signal/multi/evaluate";
import { STRATEGY_IDS, type StrategyId } from "../signal/multi/types";

const list = (v: string | undefined): StrategyId[] =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is StrategyId => (STRATEGY_IDS as readonly string[]).includes(s));

export function strategyFlags(env: NodeJS.ProcessEnv = process.env): ModuleFlags {
  const disabled = new Set(list(env.STRATEGIES_DISABLED));
  const alerting = new Set<StrategyId>(list(env.STRATEGY_ALERTS).filter((s) => s !== "strict-trend"));
  const enabled = { ...DEFAULT_FLAGS.enabled };
  const alerts = { ...DEFAULT_FLAGS.alerts };
  for (const id of STRATEGY_IDS) {
    if (disabled.has(id)) enabled[id] = false;
    if (alerting.has(id)) alerts[id] = true;
    if (!enabled[id]) alerts[id] = false;
  }
  alerts["strict-trend"] = false;
  const live = env.MULTI_LIVE === "1" || env.MULTI_LIVE === "true" ? true : env.MULTI_LIVE === "0" || env.MULTI_LIVE === "false" ? false : DEFAULT_FLAGS.live;
  return { enabled, alerts, live };
}

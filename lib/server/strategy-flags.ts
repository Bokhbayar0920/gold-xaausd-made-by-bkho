/**
 * Which multi-strategy modules run and alert, and which engine is primary, from the configuration
 * (lib/signal/multi/config.ts) with environment overrides, so nothing needs a code change:
 *
 *   DECISION_ENGINE=multi | legacy             which engine makes the dashboard's headline BUY / SELL /
 *                                              WAIT, its active setups and the primary Telegram signals.
 *                                              "legacy" (the default) = the original Strict Trend engine;
 *                                              "multi" = the multi-regime engine. Anything else = default.
 *   STRATEGIES_DISABLED=fvg,mean-reversion     switch modules off (not scanned, not shown)
 *   STRATEGY_ALERTS=fvg,asian-range            legacy engine only: also send these modules' signals — honoured
 *                                              ONLY for modules in config.ts VALIDATED_FOR_ALERTS (none yet),
 *                                              so today it has no effect (with DECISION_ENGINE=multi, the
 *                                              engine's own signals are sent)
 *   WATCHLIST_ALERTS=1                         send PRE-SIGNALS (developing, unconfirmed) as separate,
 *                                              clearly marked watchlist messages (off by default)
 *   EXIT_PROFILE=fixed | quick-profit | full   exit management of the multi-regime engine's signals
 *                                              (default fixed: the original stop and target; see
 *                                              config.ts EXIT_PROFILES and docs/optimization-report.md)
 *   MULTI_LIVE=1                               label only: the multi-strategy panel shows "Live"
 *
 * Server-only. Unknown names are ignored. The Strict Trend engine's own alerts are unaffected in
 * legacy mode (they go through the existing path); "strict-trend" in STRATEGY_ALERTS is ignored.
 */
import "server-only";
import { ENGINE_CONFIG, EXIT_PROFILES, VALIDATED_FOR_ALERTS, type ExitProfile } from "../signal/multi/config";
import { DEFAULT_FLAGS, type ModuleFlags } from "../signal/multi/evaluate";
import { STRATEGY_IDS, type EngineMode, type StrategyId } from "../signal/multi/types";

const list = (v: string | undefined): StrategyId[] =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is StrategyId => (STRATEGY_IDS as readonly string[]).includes(s));

const yes = (v: string | undefined) => v === "1" || v === "true";
const no = (v: string | undefined) => v === "0" || v === "false";

export interface ServerFlags extends ModuleFlags {
  /** The primary decision engine. */
  engine: EngineMode;
  /** PRE-SIGNAL watchlist messages on. */
  watchlistAlerts: boolean;
}

export function engineMode(env: NodeJS.ProcessEnv = process.env): EngineMode {
  const v = env.DECISION_ENGINE?.trim().toLowerCase();
  return v === "multi" || v === "legacy" ? v : ENGINE_CONFIG.defaultEngine;
}

export function strategyFlags(env: NodeJS.ProcessEnv = process.env): ServerFlags {
  const disabled = new Set(list(env.STRATEGIES_DISABLED));
  // Only modules that passed validation (a reviewed code change) can be switched on by the environment.
  const alerting = new Set<StrategyId>(list(env.STRATEGY_ALERTS).filter((s) => s !== "strict-trend" && VALIDATED_FOR_ALERTS.includes(s)));
  const enabled = { ...DEFAULT_FLAGS.enabled };
  const alerts = { ...DEFAULT_FLAGS.alerts };
  for (const id of STRATEGY_IDS) {
    if (disabled.has(id)) enabled[id] = false;
    if (alerting.has(id)) alerts[id] = true;
    if (!enabled[id]) alerts[id] = false;
  }
  alerts["strict-trend"] = false;
  const live = yes(env.MULTI_LIVE) ? true : no(env.MULTI_LIVE) ? false : DEFAULT_FLAGS.live;
  const p = env.EXIT_PROFILE?.trim();
  const exitProfile: ExitProfile = p && p in EXIT_PROFILES ? (p as ExitProfile) : "fixed";
  return { enabled, alerts, live, exitProfile, engine: engineMode(env), watchlistAlerts: yes(env.WATCHLIST_ALERTS) };
}

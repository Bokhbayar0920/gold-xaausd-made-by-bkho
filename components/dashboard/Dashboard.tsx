"use client";

/**
 * Gold Desk: XAU/USD signal and risk dashboard.
 *
 * Data flow
 *   useCandles     ->  7 days of H1 history (/api/candles: Yahoo GC=F futures)
 *   useBrokerQuote ->  the broker's live bid/ask from the MT5 data bridge (/api/quote, every 2 s)
 *   useLivePrice   ->  streaming trades (Finnhub WebSocket, OANDA:XAU_USD spot): the backup,
 *                      connected only while the broker's price is down
 *   useSignal      ->  verdict, levels, scenario models, evidence, reasoning
 *                      (/api/signal: rules engine over candles + macro + calendar).
 *                      Free (signed out or no Premium): the server sends a preview with no levels.
 *   useSetupTrack  ->  the public Strict Trend track record (/api/track-record, Supabase), by tier
 *   lib/risk.ts    ->  re-prices every scenario on each live tick
 *
 * Layout: one terminal frame. Panels tile edge to edge on a 1px grid, so
 * the hairline gaps between them are the only borders. On mobile the
 * order changes so the "what if" answer comes before the chart.
 */
import { Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useCandles } from "@/hooks/useCandles";
import { useBrokerQuote } from "@/hooks/useBrokerQuote";
import { useLivePrice } from "@/hooks/useLivePrice";
import { useSignal } from "@/hooks/useSignal";
import { useSpotBasis } from "@/hooks/useSpotBasis";
import { useSetupTrack } from "@/hooks/useSetupTrack";
import { DevTierSwitch } from "@/components/dev/DevTierSwitch";
import { RiskDisclaimer } from "@/components/legal/RiskDisclaimer";
import { TIER_RULES } from "@/lib/tier/access";
import { dayStats, shiftCandles } from "@/lib/candles";
import { useSavedTrades } from "@/hooks/useSavedTrades";
import { useSetupAlerts } from "@/hooks/useSetupAlerts";
import { ActiveTrades } from "./ActiveTrades";
import { AlertToggle } from "./AlertToggle";
import { NewsPanel } from "./NewsPanel";
import { PendingSetups } from "./PendingSetups";
import { PositionCalculator } from "./PositionCalculator";
import { SiteNav } from "./SiteNav";
import { sizePosition } from "@/lib/signal/agents/risk";
import { GOLD_SYMBOL } from "@/lib/finnhub";
import { fmtSigned } from "@/lib/format";
import { FeedStatusScreen } from "./FeedStatusScreen";
import { PriceChart } from "./PriceChart";
import type { ChartLevels } from "./PriceChart";
import { TickerBar } from "./TickerBar";
import { SetupTrackRecord } from "./SetupTrackRecord";
import { DEFAULT_MODE, type TradingMode } from "@/lib/signal/modes";
import { DEFAULT_STRATEGY, isStrategy, type Strategy } from "@/lib/signal/strategy";
import type { ActiveSetup, PreviewSetupState, SetupInfo, SetupState } from "@/lib/signal/setups/types";
import { isStyleFilter, type StyleFilter } from "@/lib/signal/styles";
import { readSizing, RiskSettings, toSizingInput, type SavedSizing } from "./RiskSettings";
import { StrategySwitcher } from "./StrategySwitcher";

const STYLE_FILTER_KEY = "gold-desk:style-filter";

function readStyleFilter(): StyleFilter {
  try {
    const saved = window.localStorage.getItem(STYLE_FILTER_KEY);
    return isStyleFilter(saved) ? saved : "all";
  } catch {
    return "all";
  }
}

/** Signed out: the running setups' names (the verdict's first, then every mode's), without levels. */
function previewSetups(setups: SetupState | PreviewSetupState): SetupInfo[] {
  const list = [...(setups.setup ? [setups.setup] : []), ...(setups.allModes?.active ?? setups.active ?? [])];
  const seen = new Set<string>();
  return list.filter((s) => !("levels" in s) && !seen.has(s.id) && seen.add(s.id));
}
// v2: the key changed with the engine switch, so a choice saved when Strict Trend was the only default
// doesn't pin anyone to it. No saved choice = the server's primary engine.
const STRATEGY_KEY = "gold-desk:strategy-v2";

function readStrategy(): Strategy | null {
  try {
    const saved = window.localStorage.getItem(STRATEGY_KEY);
    return isStrategy(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Pending setups of every mode (and every chart's gate), when the signal carries them. */
function pendingView<S extends SetupState | PreviewSetupState>(setups: S): S {
  return setups.allModes ? { ...setups, pending: setups.allModes.pending, gates: setups.allModes.gates } : setups;
}

export default function Dashboard() {
  const history = useCandles();
  // Live trades reach the screen every 100 ms (the WebSocket pushes them; nothing is polled).
  // The broker's MT5 price; the streaming feed only while that's down (it's the backup).
  const broker = useBrokerQuote();
  const stream = useLivePrice(GOLD_SYMBOL, { flushMs: 100, enabled: broker.state === "down" });
  const live = broker.state === "up" ? broker : stream;
  const { getAccessToken, userId, status: authStatus } = useAuth();
  const { t, lang } = useI18n();
  const { state: trackRecord, loadMore: loadMoreTrack } = useSetupTrack(getAccessToken, userId);
  const mode: TradingMode = DEFAULT_MODE;
  // Strict Trend or Active / Range: which setup engine the setups come from
  // (null until the user picks one: the server's primary engine).
  const [strategy, setStrategy] = useState<Strategy | null>(readStrategy);
  const changeStrategy = (next: Strategy) => {
    setStrategy(next);
    try {
      window.localStorage.setItem(STRATEGY_KEY, next);
    } catch {
      // Private mode: the choice lasts until reload.
    }
  };

  // Balance and risk % for the lot sizes shown on each setup. Saved in localStorage by RiskSettings.
  const [sizingInputs, setSizingInputs] = useState<SavedSizing>(readSizing);
  // False while either field holds an invalid entry: sizing pauses rather than using old numbers.
  const [sizingActive, setSizingActive] = useState(true);
  const sizingNow = sizingActive ? toSizingInput(sizingInputs) : null;

  // History is COMEX futures, which trade above spot. Shift it onto spot by
  // the gap measured at matched timestamps (see useSpotBasis).
  const measured = useSpotBasis(history.status === "ready" ? history.meta : null, live.price, live.priceAt);
  // MT5 candles are already the broker's spot prices: nothing to shift.
  const mt5History = history.status === "ready" && history.meta.dataSource === "mt5";
  const basis = mt5History ? { delta: 0, matched: true, asOf: history.meta.asOf, contract: history.meta.ticker } : measured;
  const delta = basis?.delta ?? null;

  // The signal uses the same shift, and the live spot at fetch time, so its
  // levels and text match the chart and ticker.
  const { priceAt } = live;
  const signal = useSignal(delta, { getSpot: () => priceAt(Date.now(), 120_000), getAccessToken, userId, mode, strategy });

  // Signed in (any plan): the alert settings panel exists (it shows the upgrade prompt on Free).
  // The full signal (levels, gates) only reaches Premium: that's `access === "full"`.
  const signedIn = authStatus === "signed-in";
  // The verdict's setup, straight from the server on every refresh: nothing is pinned on this
  // device, so a newer setup shows (and rings) as soon as the engine reports it.
  const current: ActiveSetup | null = signal.status === "ready" && signal.data.access === "full" ? signal.data.setups.setup : null;
  // The device lock is gone: drop what older versions saved for it.
  useEffect(() => {
    try {
      window.localStorage.removeItem("gold-desk:locked-setup");
      window.localStorage.removeItem("gold-desk:finished-setups");
    } catch {
      // Storage blocked: nothing saved to clear.
    }
  }, []);
  // Every setup running now, not just the verdict's: each new one is shown and alerted.
  // Every mode's, for Active trades (filtered by style there) and the alerts.
  const running: ActiveSetup[] =
    signal.status === "ready" && signal.data.access === "full"
      ? (signal.data.setups.allModes?.active ?? signal.data.setups.active ?? [])
      : [];
  // All / Scalp / Day trade / Swing for Active trades and Pending setups, remembered on this device.
  const [styleFilter, setStyleFilter] = useState<StyleFilter>(readStyleFilter);
  const changeStyleFilter = (next: StyleFilter) => {
    setStyleFilter(next);
    try {
      window.localStorage.setItem(STYLE_FILTER_KEY, next);
    } catch {
      // Private mode: the choice lasts until reload.
    }
  };
  // Neutral -> Buy/Sell: one notification per new setup; the owner's dashboard also broadcasts it.
  // Setup alerts only on the broker's real-time data: the backup is about 10 minutes late.
  const backupData = signal.status === "ready" && signal.data.dataSource === "yahoo";
  const alerts = useSetupAlerts({
    current,
    running,
    paused: backupData,
    signedIn,
    signedOut: authStatus === "signed-out",
    lang,
    getAccessToken,
  });
  // Trades saved for background TP / SL alerts (Premium, like every alert).
  const savedTrades = useSavedTrades({ enabled: signedIn && alerts.premium, getAccessToken });
  const alertsReady = alerts.enabled && (alerts.settings?.telegram.linked ?? false);
  // The position calculator's levels while it has a plan: drawn on the chart instead of the setup's.
  const [calcPlan, setCalcPlan] = useState<ChartLevels | null>(null);

  const hourly = useMemo(() => shiftCandles(history.candles, delta ?? 0), [history.candles, delta]);
  const day = useMemo(() => dayStats(hourly), [hourly]);

  const historySource =
    history.status === "ready"
      ? mt5History
        ? t.chart.sourceMt5(history.meta.ticker)
        : t.chart.source(
          history.meta.name,
          history.meta.ticker,
          basis === null ? null : fmtSigned(basis.delta),
          basis?.matched ?? false,
        )
      : undefined;

  // Latest trade wins; before the first trade, fall back to the last candle close.
  const price = live.price ?? hourly[hourly.length - 1]?.close ?? null;

  if (price === null || signal.status !== "ready") {
    return <FeedStatusScreen live={live} history={history} signal={signal} hasPrice={price !== null} />;
  }

  const { market } = signal.data;
  const shownStrategy: Strategy = signal.data.setups.strategy ?? DEFAULT_STRATEGY;
  const full = signal.data.access === "full" ? signal.data : null;

  return (
    <main className="mx-auto max-w-[1680px] p-2 sm:p-4">
      <h1 className="sr-only">XAU/USD signal and risk dashboard</h1>
      <SiteNav alertsAvailable={signedIn} tier={signal.data.tier} />
      {signal.data.tier === "free" && (
        <p role="status" className="mb-2 flex flex-wrap items-start gap-x-2 gap-y-1 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-xs text-fg-2 sm:mb-3">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-info" />
          <span className="min-w-0 flex-1">{t.tier.freeBanner(TIER_RULES.freeDelayMinutes)}</span>
          <Link href="/pricing" className="font-semibold text-fg underline-offset-2 hover:underline">
            {t.tier.upgrade}
          </Link>
        </p>
      )}
      {backupData && (
        <p role="status" className="mb-2 flex items-start gap-2 rounded-lg border border-risk/40 bg-risk/10 px-3 py-2 text-xs text-risk sm:mb-3">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {t.dataSource.backup}
        </p>
      )}

      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-12">
        <TickerBar
          market={market}
          quote={{ price, previous: live.previous ?? price, tick: live.tick }}
          day={day}
          feed={{ status: live.status, message: live.message }}
          priceFromHistory={live.price === null}
          broker={broker.state === "up" ? { symbol: broker.symbol, ask: broker.ask, spread: broker.spread } : null}
        />

        <StrategySwitcher strategy={strategy ?? shownStrategy} onChange={changeStrategy} updating={strategy !== null && shownStrategy !== strategy} />
        <RiskSettings
          value={sizingInputs}
          onChange={(next, active) => {
            setSizingInputs(next);
            setSizingActive(active);
          }}
        />

        <PriceChart
          levels={calcPlan ?? (current ? current.levels : null)}
          levelsSource={calcPlan ? "calculator" : current ? "setup" : null}
          headerExtra={signedIn ? <AlertToggle alerts={alerts} /> : undefined}
          levelsNote={!full ? (signedIn ? t.tier.lockedLevels(TIER_RULES.freeDelayMinutes) : t.chart.signInLevels) : current ? null : t.chart.waitNoLevels}
          hourly={hourly}
          shift={delta ?? 0}
          historyStatus={history.status}
          historyError={history.status === "error" ? history.error : undefined}
          historySource={historySource}
          livePrice={live.price}
          liveTime={live.time}
          className="order-3 lg:order-2 lg:col-span-7 xl:col-span-8"
        />

        {/* 1b. What's open now, and what's about to trigger */}
        <ActiveTrades
          current={current}
          running={running}
          previews={full ? [] : previewSetups(signal.data.setups)}
          price={price}
          sizingFor={(s) => (sizingNow ? sizePosition(Math.abs(s.levels.entry - s.levels.stopLoss), sizingNow) : undefined)}
          saved={savedTrades}
          alertsReady={alertsReady}
          filter={styleFilter}
          onFilter={changeStyleFilter}
          className="order-2 lg:order-3 lg:col-span-6"
        />
        <PendingSetups
          setups={pendingView(signal.data.setups)}
          filter={styleFilter}
          onFilter={changeStyleFilter}
          price={price}
          tradeRunning={running.length > 0}
          className="order-2 lg:order-3 lg:col-span-6"
        />
        {/* 1c. How big to trade it: lots from the risk, entry and stop (filled from the setups above) */}
        <PositionCalculator
          current={current}
          running={running}
          pending={full ? full.setups.pending : []}
          price={price}
          sizing={sizingInputs}
          onSizingChange={(next) => {
            setSizingInputs(next);
            setSizingActive(true);
          }}
          tradeStore={savedTrades}
          onPlanChange={setCalcPlan}
          premiumHint={signedIn && alerts.settings !== null && !alerts.premium}
          className="order-2 lg:order-3 lg:col-span-12"
        />

        {/* 4. How past calls played out: the public, unedited Strict Trend record */}
        <SetupTrackRecord state={trackRecord} onLoadMore={loadMoreTrack} className="order-5 lg:col-span-12" />

        {/* 5. International news: the dollar, the 10-year yield and the scheduled US releases */}
        <NewsPanel drivers={signal.data.fundamentals} events={market.upcomingEvents ?? []} className="order-6 lg:col-span-12" />

      </div>

      {/* What this is (analytics, not advice), the risk, and the user's own regulatory duty. */}
      <footer className="mt-3 space-y-3">
        <a href="/research/historical" className="inline-block text-xs text-fg-3 underline-offset-2 hover:text-fg-2 hover:underline">Historical research · December 2019 educational case</a>
        <RiskDisclaimer />
        <DevTierSwitch />
      </footer>
    </main>
  );
}

"use client";

/**
 * Gold Desk: XAU/USD signal and risk dashboard.
 *
 * Data flow
 *   useCandles     ->  7 days of H1 history (/api/candles: Yahoo GC=F futures)
 *   useLivePrice   ->  streaming trades (Finnhub WebSocket, OANDA:XAU_USD spot)
 *   useSignal      ->  verdict, levels, scenario models, evidence, reasoning
 *                      (/api/signal: rules engine over candles + macro + calendar).
 *                      Signed out, the server sends a preview with no levels.
 *   useTrackRecord ->  past signals and win rate (/api/history, Supabase)
 *   lib/risk.ts    ->  re-prices every scenario on each live tick
 *
 * Layout: one terminal frame. Panels tile edge to edge on a 1px grid, so
 * the hairline gaps between them are the only borders. On mobile the
 * order changes so the "what if" answer comes before the chart.
 */
import { useCallback, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useCandles } from "@/hooks/useCandles";
import { useDeskAccess } from "@/hooks/useDeskAccess";
import { useLivePrice } from "@/hooks/useLivePrice";
import { useNow } from "@/hooks/useNow";
import { useSignal } from "@/hooks/useSignal";
import { useSpotBasis } from "@/hooks/useSpotBasis";
import { useTrackRecord } from "@/hooks/useTrackRecord";
import { dayStats, shiftCandles } from "@/lib/candles";
import { useLockedSetup } from "@/hooks/useLockedSetup";
import { useLivePositions } from "@/hooks/useLivePositions";
import { useSetupAlerts } from "@/hooks/useSetupAlerts";
import { ActiveTrades } from "./ActiveTrades";
import { AlertToggle } from "./AlertToggle";
import { PendingSetups } from "./PendingSetups";
import { sizePosition } from "@/lib/signal/agents/risk";
import { GOLD_SYMBOL } from "@/lib/finnhub";
import { fmtSigned } from "@/lib/format";
import { evaluateScenario, eventRiskAt } from "@/lib/risk";
import { AnalysisReasoning } from "./AnalysisReasoning";
import { BeginnerTip } from "./BeginnerTip";
import { FeedStatusScreen } from "./FeedStatusScreen";
import { DirectionGauge } from "./DirectionGauge";
import { MacroDrivers } from "./MacroDrivers";
import { PriceChart } from "./PriceChart";
import { ScenarioSection, type LotSize, type ScenarioResults } from "./ScenarioSection";
import { TechnicalEvidence } from "./TechnicalEvidence";
import { TickerBar } from "./TickerBar";
import { TrackRecordPanel } from "./TrackRecordPanel";
import { TradingDesk } from "./TradingDesk";
import { ManualTradeButton } from "@/components/trading/ManualTradeButton";
import { TradeButton } from "@/components/trading/TradeButton";
import { DEFAULT_MODE, isTradingMode, type TradingMode } from "@/lib/signal/modes";
import { DEFAULT_STRATEGY, isStrategy, type Strategy } from "@/lib/signal/strategy";
import { ModeSwitcher } from "./ModeSwitcher";
import { readSizing, RiskSettings, toSizingInput, useDebounced, type SavedSizing } from "./RiskSettings";
import { StrategySwitcher } from "./StrategySwitcher";
import { VerdictPanel } from "./VerdictPanel";

const MODE_KEY = "gold-desk:mode";
const STRATEGY_KEY = "gold-desk:strategy";

function readStrategy(): Strategy {
  try {
    const saved = window.localStorage.getItem(STRATEGY_KEY);
    return isStrategy(saved) ? saved : DEFAULT_STRATEGY;
  } catch {
    return DEFAULT_STRATEGY;
  }
}

function readMode(): TradingMode {
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    return isTradingMode(saved) ? saved : DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE;
  }
}

export default function Dashboard() {
  const history = useCandles();
  // Live trades reach the screen every 100 ms (the WebSocket pushes them; nothing is polled).
  const live = useLivePrice(GOLD_SYMBOL, { flushMs: 100 });
  const now = useNow(30_000);
  const { getAccessToken, userId, status: authStatus } = useAuth();
  const { t, lang } = useI18n();
  const trackRecord = useTrackRecord(getAccessToken, userId);
  // The trading desk (positions, kill switch, account stats) reads the owner's MT5 account:
  // only users who may trade get it, and only they make its requests. Sticky per user, so a
  // failed broker refresh can't take the kill switch away.
  const deskOn = useDeskAccess();
  // One poller for the owner's MT5 positions: the trading desk and the Active / Pending panels share it.
  const positions = useLivePositions(deskOn);
  const [lots, setLots] = useState<LotSize>(0.1);
  // The dashboard renders client-only, so reading the saved mode in the initializer is safe.
  const [mode, setMode] = useState<TradingMode>(readMode);
  const changeMode = (next: TradingMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // Private mode: the choice lasts until reload.
    }
  };
  // Mode A Strict Trend (default) or Mode B Active / Range: which setup engine the setups come from.
  const [strategy, setStrategy] = useState<Strategy>(readStrategy);
  const changeStrategy = (next: Strategy) => {
    setStrategy(next);
    try {
      window.localStorage.setItem(STRATEGY_KEY, next);
    } catch {
      // Private mode: the choice lasts until reload.
    }
  };

  // Balance and risk % for the risk agent's lot size. Saved in localStorage by RiskSettings;
  // the signal refetches only once the numbers have been still for 600 ms.
  const [sizingInputs, setSizingInputs] = useState<SavedSizing>(readSizing);
  // False while either field holds an invalid entry: sizing pauses rather than using old numbers.
  const [sizingActive, setSizingActive] = useState(true);
  const sizingNow = sizingActive ? toSizingInput(sizingInputs) : null;
  const sizing = useDebounced(sizingNow, sizingNow ? `${sizingNow.balance}|${sizingNow.riskPercent}` : "none");

  // History is COMEX futures, which trade above spot. Shift it onto spot by
  // the gap measured at matched timestamps (see useSpotBasis).
  const basis = useSpotBasis(history.status === "ready" ? history.meta : null, live.price, live.priceAt);
  const delta = basis?.delta ?? null;

  // The signal uses the same shift, and the live spot at fetch time, so its
  // levels and text match the chart and ticker.
  const { priceAt } = live;
  const signal = useSignal(delta, { getSpot: () => priceAt(Date.now(), 120_000), getAccessToken, userId, mode, strategy, sizing });

  // The one setup on screen: locked on this device until the live price reaches its stop or target.
  const setupState = signal.status === "ready" ? signal.data.setups : null;
  const signedIn = signal.status === "ready" && signal.data.access === "full";
  const getLivePrice = useCallback(() => live.price, [live.price]);
  const { locked, finished } = useLockedSetup(setupState, signedIn, getLivePrice);
  // Neutral -> Buy/Sell: one notification per new setup; the owner's dashboard also broadcasts it.
  const alerts = useSetupAlerts({ locked, signedIn, signedOut: authStatus === "signed-out", owner: deskOn, lang, getAccessToken });

  const hourly = useMemo(() => shiftCandles(history.candles, delta ?? 0), [history.candles, delta]);
  const day = useMemo(() => dayStats(hourly), [hourly]);

  const historySource =
    history.status === "ready"
      ? t.chart.source(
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

  const { market, plan, technicals, fundamentals, reasoning, score } = signal.data;
  // What's on screen is the last signal received: until the new mode's arrives, it's the previous mode's.
  const shownMode = signal.data.mode ?? DEFAULT_MODE;
  const shownStrategy: Strategy = signal.data.setups.strategy ?? DEFAULT_STRATEGY;
  // Manual Buy/Sell from the scenario cards: the server recomputes the same signal (mode, shift, spot).
  const manualParams = () => ({ shift: delta, spot: priceAt(Date.now(), 120_000), tradingMode: shownMode, strategy: shownStrategy });
  const full = signal.data.access === "full" ? signal.data : null;
  // The size on screen, but only once it matches the inputs as they are now: for 600 ms plus the
  // fetch after an edit, the signal still carries the previous numbers. The trade dialog must not
  // open at a size for an old balance or risk %.
  // Lot size for the locked setup: the user's balance and risk % over its stop distance.
  const lockedSizing = locked && sizingNow ? sizePosition(Math.abs(locked.levels.entry - locked.levels.stopLoss), sizingNow) : undefined;

  // Every scenario is re-priced against the live price on each tick. Event
  // risk only counts while the release is inside the trade window. Signed-out
  // visitors have no levels (the server didn't send them), so no scenarios.
  const ctx = {
    dailyAtr: market.dailyAtr,
    eventRisk: now === null ? 0 : eventRiskAt(market.nextEvent, now.getTime()),
  };
  let results: ScenarioResults | null = null;
  if (full) {
    const { scenarios } = full;
    results = {
      buyNow: evaluateScenario(price, scenarios.buyNow, ctx),
      sellNow: evaluateScenario(price, scenarios.sellNow, ctx),
      buyAlternative: {
        ...evaluateScenario(scenarios.buyAlternative.entry, scenarios.buyAlternative, ctx),
        label: scenarios.buyAlternative.label,
      },
      sellAlternative: {
        ...evaluateScenario(scenarios.sellAlternative.entry, scenarios.sellAlternative, ctx),
        label: scenarios.sellAlternative.label,
      },
    };
  }

  return (
    <main className="mx-auto max-w-[1680px] p-2 sm:p-4">
      <h1 className="sr-only">XAU/USD signal and risk dashboard</h1>

      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-12">
        <TickerBar
          market={market}
          quote={{ price, previous: live.previous ?? price, tick: live.tick }}
          day={day}
          feed={{ status: live.status, message: live.message }}
          priceFromHistory={live.price === null}
        />

        {/* 0. How the user trades: changes every level below */}
        <ModeSwitcher mode={mode} onChange={changeMode} updating={shownMode !== mode} />
        <StrategySwitcher strategy={strategy} onChange={changeStrategy} updating={shownStrategy !== strategy} />
        <RiskSettings
          value={sizingInputs}
          onChange={(next, active) => {
            setSizingInputs(next);
            setSizingActive(active);
          }}
        />

        {/* The direction score behind the verdict: always visible, phones included */}
        {score.direction && <DirectionGauge score={score.direction} thresholds={score.thresholds} />}

        {/* 1. The answer */}
        <VerdictPanel
          setups={signal.data.setups}
          locked={locked}
          finished={finished}
          price={price}
          asOf={signal.data.generatedAt}
          mode={shownMode}
          strategy={shownStrategy}
          sizing={lockedSizing}
          advisor={
            <BeginnerTip
              recommendation={locked ? (locked.side === "long" ? "buy" : "sell") : "hold"}
              range={locked?.pattern === "range-bounce"}
            />
          }
          action={
            locked && (
              <TradeButton
                setup={locked}
                lots={lots}
                recommendedLots={lockedSizing && !lockedSizing.highRisk ? lockedSizing.lots : undefined}
                riskBudget={lockedSizing?.riskAmount}
                getSignalParams={() => ({ shift: delta, spot: priceAt(Date.now(), 120_000), tradingMode: shownMode, strategy: shownStrategy })}
              />
            )
          }
          className="order-1 lg:col-span-5 xl:col-span-4"
        />
        <PriceChart
          levels={locked ? locked.levels : null}
          headerExtra={signedIn ? <AlertToggle alerts={alerts} /> : undefined}
          levelsNote={!full ? t.chart.signInLevels : locked ? null : t.chart.waitNoLevels}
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
          locked={locked}
          preview={!full && signal.data.setups.setup && !("levels" in signal.data.setups.setup) ? signal.data.setups.setup : null}
          price={price}
          sizing={lockedSizing}
          desk={deskOn ? positions : null}
          className="order-2 lg:order-3 lg:col-span-6"
        />
        <PendingSetups
          setups={signal.data.setups}
          price={price}
          tradeRunning={locked !== null}
          desk={deskOn ? positions : null}
          className="order-2 lg:order-3 lg:col-span-6"
        />

        {/* 2. What if I buy / sell now? */}
        <ScenarioSection
          lots={lots}
          onLotsChange={setLots}
          results={results}
          preferred={plan.direction === "long" ? "buy" : "sell"}
          actions={
            full
              ? {
                  buy: <ManualTradeButton side="buy" lots={lots} getSignalParams={manualParams} />,
                  sell: <ManualTradeButton side="sell" lots={lots} getSignalParams={manualParams} />,
                }
              : undefined
          }
          className="order-2 lg:order-3 lg:col-span-12"
        />

        {/* 3. The owner's account: kill switch, live positions, performance */}
        {deskOn && <TradingDesk positions={positions} className="order-4 lg:col-span-12" />}

        {/* 4. How past calls played out */}
        <TrackRecordPanel state={trackRecord} className="order-5 lg:col-span-12" />

        {/* 5. The evidence */}
        <TechnicalEvidence score={score} signals={technicals} className="order-6 lg:col-span-12 xl:col-span-7" />
        <MacroDrivers score={score} drivers={fundamentals} events={market.upcomingEvents ?? []} className="order-7 lg:col-span-12 xl:col-span-5" />
        <AnalysisReasoning
          reasoning={reasoning}
          score={score}
          locked={!full}
          className="order-8 lg:col-span-12"
        />
      </div>
    </main>
  );
}

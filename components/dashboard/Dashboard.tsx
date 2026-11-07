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
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useCandles } from "@/hooks/useCandles";
import { useLivePrice } from "@/hooks/useLivePrice";
import { useNow } from "@/hooks/useNow";
import { useSignal } from "@/hooks/useSignal";
import { useSpotBasis } from "@/hooks/useSpotBasis";
import { useTrackRecord } from "@/hooks/useTrackRecord";
import { dayStats, shiftCandles } from "@/lib/candles";
import { GOLD_SYMBOL } from "@/lib/finnhub";
import { fmtSigned } from "@/lib/format";
import { evaluateScenario, eventRiskAt } from "@/lib/risk";
import { AnalysisReasoning } from "./AnalysisReasoning";
import { BeginnerTip } from "./BeginnerTip";
import { FeedStatusScreen } from "./FeedStatusScreen";
import { MacroDrivers } from "./MacroDrivers";
import { PriceChart } from "./PriceChart";
import { ScenarioSection, type LotSize, type ScenarioResults } from "./ScenarioSection";
import { TechnicalEvidence } from "./TechnicalEvidence";
import { TickerBar } from "./TickerBar";
import { TrackRecordPanel } from "./TrackRecordPanel";
import { TradeButton } from "@/components/trading/TradeButton";
import { VerdictPanel } from "./VerdictPanel";

export default function Dashboard() {
  const history = useCandles();
  const live = useLivePrice(GOLD_SYMBOL);
  const now = useNow(30_000);
  const { getAccessToken, userId } = useAuth();
  const { t } = useI18n();
  const trackRecord = useTrackRecord(getAccessToken, userId);
  const [lots, setLots] = useState<LotSize>(0.1);

  // History is COMEX futures, which trade above spot. Shift it onto spot by
  // the gap measured at matched timestamps (see useSpotBasis).
  const basis = useSpotBasis(history.status === "ready" ? history.meta : null, live.price, live.priceAt);
  const delta = basis?.delta ?? null;

  // The signal uses the same shift, and the live spot at fetch time, so its
  // levels and text match the chart and ticker.
  const { priceAt } = live;
  const signal = useSignal(delta, { getSpot: () => priceAt(Date.now(), 120_000), getAccessToken, userId });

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
  const full = signal.data.access === "full" ? signal.data : null;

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

        {/* 1. The answer */}
        <VerdictPanel
          plan={plan}
          price={price}
          asOf={signal.data.generatedAt}
          priceBasis={signal.data.priceBasis.kind}
          advisor={<BeginnerTip recommendation={plan.recommendation} />}
          action={
            full && (
              <TradeButton
                plan={full.plan}
                lots={lots}
                getSignalParams={() => ({ shift: delta, spot: priceAt(Date.now(), 120_000) })}
              />
            )
          }
          className="order-1 lg:col-span-5 xl:col-span-4"
        />
        <PriceChart
          levels={full ? full.plan : null}
          hourly={hourly}
          historyStatus={history.status}
          historyError={history.status === "error" ? history.error : undefined}
          historySource={historySource}
          livePrice={live.price}
          liveTime={live.time}
          className="order-3 lg:order-2 lg:col-span-7 xl:col-span-8"
        />

        {/* 2. What if I buy / sell now? */}
        <ScenarioSection
          lots={lots}
          onLotsChange={setLots}
          results={results}
          preferred={plan.direction === "long" ? "buy" : "sell"}
          className="order-2 lg:order-3 lg:col-span-12"
        />

        {/* 3. How past calls played out */}
        <TrackRecordPanel state={trackRecord} className="order-4 lg:col-span-12" />

        {/* 4. The evidence */}
        <TechnicalEvidence signals={technicals} className="order-5 lg:col-span-12 xl:col-span-7" />
        <MacroDrivers drivers={fundamentals} className="order-6 lg:col-span-12 xl:col-span-5" />
        <AnalysisReasoning
          reasoning={reasoning}
          score={score}
          locked={!full}
          className="order-7 lg:col-span-12"
        />
      </div>
    </main>
  );
}

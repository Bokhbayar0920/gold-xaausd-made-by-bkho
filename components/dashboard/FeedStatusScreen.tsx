"use client";
import styles from "./Dashboard.module.css";
import { Skeleton } from "@/components/ui/Skeleton";

import { KeyRound, LoaderCircle, PlugZap } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { CandlesState } from "@/hooks/useCandles";
import type { LivePrice } from "@/hooks/useLivePrice";
import { useNow } from "@/hooks/useNow";
import type { SignalState } from "@/hooks/useSignal";
import { GOLD_SYMBOL } from "@/lib/finnhub";
import { isGoldMarketOpen } from "@/lib/market-hours";

interface FeedStatusScreenProps {
  live: LivePrice;
  history: CandlesState;
  signal: SignalState;
  /** True once a price exists (history or live), so only the signal is pending. */
  hasPrice: boolean;
}

/**
 * Shown in place of the dashboard until it has both a price (chart history
 * from Yahoo or the first live trade from Finnhub) and a signal.
 */
export function FeedStatusScreen({ live, history, signal, hasPrice }: FeedStatusScreenProps) {
  const now = useNow(60_000);
  const { t: dict } = useI18n();
  const t = dict.feed;

  let Icon = LoaderCircle;
  let title = t.loadingTitle;
  let body: React.ReactNode = t.loadingBody;

  if (hasPrice && signal.status === "loading") {
    title = t.calcTitle;
    body = t.calcBody;
  } else if (hasPrice && signal.status === "error") {
    Icon = PlugZap;
    title = t.signalErrorTitle;
    body = (
      <>
        <p>{signal.error}</p>
        <p className="mt-2">{t.signalErrorRetry}</p>
      </>
    );
  } else if (history.status === "error") {
    const closed = now !== null && !isGoldMarketOpen(now);
    Icon = live.status === "no-key" ? KeyRound : PlugZap;
    title = t.noPriceTitle;
    body = (
      <>
        <p>
          {t.historyFailed} {history.error}
        </p>
        {live.status === "no-key" ? (
          <>
            <p className="mt-2">
              The live price needs a Finnhub key too. Create <code className="num text-fg">.env.local</code> in
              the project root containing:
            </p>
            <pre className="num mt-3 overflow-x-auto rounded-md border border-line bg-canvas px-3 py-2.5 text-xs text-fg">
              NEXT_PUBLIC_FINNHUB_API_KEY=your_key_here
            </pre>
            <p className="mt-3">Then restart the dev server. Next.js only reads env files at startup.</p>
          </>
        ) : (
          <p className="mt-2">
            {closed
              ? "Spot gold is closed for the weekend, so no live trades will arrive until it reopens Sunday at 23:00 UTC."
              : `Waiting for the first live trade on ${GOLD_SYMBOL}. The dashboard opens as soon as one arrives.`}
          </p>
        )}
        {live.status === "error" && live.message && <p className="mt-2 text-risk">Stream error: {live.message}</p>}
      </>
    );
  }

  return (
    <main className={`${styles.statusScreen} mx-auto grid max-w-[1680px] place-items-center p-4`}>
      <section
        role="status"
        className="w-full max-w-md rounded-xl border border-line bg-panel p-6 text-sm leading-relaxed text-fg-2"
      >
        <Icon
          aria-hidden
          className={`size-5 text-fg-2 ${Icon === LoaderCircle ? "motion-safe:animate-spin" : ""}`}
        />
        <h1 className="mt-4 text-base font-semibold text-fg">{title}</h1>
        <div className="mt-2">{body}</div>
        {Icon === LoaderCircle && <Skeleton />}
      </section>
    </main>
  );
}

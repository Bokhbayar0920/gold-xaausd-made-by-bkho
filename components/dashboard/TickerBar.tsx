"use client";

import { ArrowDown, ArrowUp, CalendarClock, Radio } from "lucide-react";
import { AccountButton } from "@/components/auth/AccountButton";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { LanguageToggle } from "@/components/i18n/LanguageToggle";
import { useNow } from "@/hooks/useNow";
import type { FeedStatus } from "@/hooks/useLivePrice";
import type { DayStats } from "@/lib/candles";
import { cn } from "@/lib/cn";
import { fmtPct, fmtPrice, fmtSigned, fmtUtcTime } from "@/lib/format";
import type { Dict } from "@/lib/i18n/dictionary";
import { isGoldMarketOpen } from "@/lib/market-hours";
import type { MarketSnapshot } from "@/lib/types";

export interface Quote {
  price: number;
  previous: number;
  /** Increments per update; replays the tick flash. 0 means no live trade yet. */
  tick: number;
}

interface TickerBarProps {
  market: MarketSnapshot;
  quote: Quote;
  /** Null when Finnhub history isn't available (e.g. free plan). */
  day: DayStats | null;
  feed: { status: FeedStatus; message?: string };
  /** True when no live trade has arrived and the price is the last futures close. */
  priceFromHistory?: boolean;
  /** The broker's live quote from MT5 (the price shown is its bid); null on the backup feed. */
  broker?: { symbol: string | null; ask: number | null; spread: number | null } | null;
}

/** Plain-language feed state, shown where the mock build said "Simulated feed". */
function feedLabel(t: Dict["ticker"], status: FeedStatus, marketOpen: boolean | null, message?: string, mt5 = false) {
  switch (status) {
    case "live":
      return { text: mt5 ? t.feed.liveMt5 : t.feed.live, tone: "text-fg-3" };
    case "waiting":
      return { text: marketOpen === false ? t.feed.marketClosed : t.feed.waiting, tone: "text-fg-3" };
    case "connecting":
      return { text: t.feed.connecting, tone: "text-fg-3" };
    case "reconnecting":
      return { text: t.feed.reconnecting, tone: "text-risk" };
    case "error":
      return { text: t.feedError(message), tone: "text-risk" };
    case "no-key":
      return { text: t.feed.noKey, tone: "text-risk" };
  }
}

/** 27d 23h / 3h 12m / 12m / 45s, with the unit words of the current language. */
function duration(ms: number, u: Dict["ticker"]["duration"]) {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total >= 48 * 3600) return `${Math.floor(total / 86400)}${u.d} ${Math.floor((total % 86400) / 3600)}${u.h}`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return `${h}${u.h} ${m}${u.m}`;
  if (m > 0) return `${m}${u.m}`;
  return `${total}${u.s}`;
}

export function TickerBar({ market, quote, day, feed, priceFromHistory = false, broker = null }: TickerBarProps) {
  const { t: dict } = useI18n();
  const t = dict.ticker;
  const now = useNow(1000);
  const marketOpen = now === null ? null : isGoldMarketOpen(now);

  const change = day ? quote.price - day.open : null;
  const changePct = day && change !== null ? (change / day.open) * 100 : null;
  const up = (change ?? 0) >= 0;

  // Live price can poke outside the stored 24h range between refreshes.
  const high = day ? Math.max(day.high, quote.price) : null;
  const low = day ? Math.min(day.low, quote.price) : null;
  const rangePos = high !== null && low !== null && high > low ? ((quote.price - low) / (high - low)) * 100 : 50;

  const event = market.nextEvent;
  const eventMs = event ? Date.parse(event.time) : NaN;
  const countdown =
    event === null
      ? ""
      : now === null
        ? fmtUtcTime(event.time)
        : eventMs > now.getTime()
          ? t.eventIn(duration(eventMs - now.getTime(), t.duration))
          : t.released;

  const status = feedLabel(t, feed.status, marketOpen, feed.message, broker !== null);

  return (
    <header className="col-span-full flex flex-wrap items-center gap-x-8 gap-y-4 bg-frame px-4 py-3.5 sm:px-5">
      {/* Brand: gold's periodic-table tile. The only place gold is used. */}
      <div className="flex items-center gap-3 max-md:-order-2">
        <div
          aria-hidden
          className="grid size-9 place-items-center rounded-[5px] border border-gold/60 bg-gold/10 leading-none text-gold"
        >
          <span className="num text-[8px] opacity-80">79</span>
          <span className="-mt-1 text-sm font-bold">Au</span>
        </div>
        <span className="text-sm font-semibold tracking-[-0.01em]">Gold Desk</span>
      </div>

      {/* Live price and 24h change */}
      <div className="flex items-baseline gap-3" aria-live="off">
        <span className="text-xs font-medium text-fg-2">{market.symbol}</span>
        <span
          key={quote.tick}
          className={cn(
            "num text-[1.75rem] leading-none font-medium",
            quote.tick > 0 && (quote.price >= quote.previous ? "tick-up" : "tick-down"),
          )}
        >
          {fmtPrice(quote.price)}
        </span>
        {change !== null && changePct !== null ? (
          <span className={cn("num inline-flex items-center gap-1 text-sm", up ? "text-bull" : "text-bear")}>
            {up ? <ArrowUp aria-hidden className="size-3.5" /> : <ArrowDown aria-hidden className="size-3.5" />}
            {fmtSigned(change)} ({fmtPct(changePct)})
            <span className="sr-only">{t.over24h}</span>
          </span>
        ) : (
          <span className="text-xs text-fg-3" title={t.changeNeedsHistory}>
            {t.changeUnavailable}
          </span>
        )}
      </div>

      {/* Where price sits inside the last 24 hours */}
      {high !== null && low !== null && (
        <div className="flex items-center gap-3">
          <span className="text-xs text-fg-3">{t.range24h}</span>
          <span className="num text-xs text-fg-2">{fmtPrice(low)}</span>
          <div className="relative h-1 w-24 rounded-full bg-line" aria-hidden>
            <div
              className="absolute top-1/2 h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg"
              style={{ left: `${rangePos}%` }}
            />
          </div>
          <span className="num text-xs text-fg-2">{fmtPrice(high)}</span>
        </div>
      )}

      {/* Next scheduled risk event, from the release calendar */}
      {event && (
        <div className="flex items-center gap-2.5">
          <CalendarClock aria-hidden className="size-4 shrink-0 text-risk" />
          <div className="leading-tight">
            <p className="text-xs text-fg">
              {dict.eventName(event.name)} <span className="num text-risk">{countdown}</span>
            </p>
            <p className="text-2xs text-fg-3">{t.typicalMove(event.expectedMove)}</p>
          </div>
        </div>
      )}

      <div role="status" className={cn("flex items-center gap-1.5 text-2xs", status.tone)}>
        <Radio aria-hidden className="size-3.5" />
        {status.text}
        {priceFromHistory && feed.status !== "live" && t.futuresClose}
      </div>

      {/* The broker's quote: bid (the price above), ask and spread, from MT5. */}
      {broker && broker.ask !== null && broker.spread !== null && (
        <p className="num flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-fg-3">
          <span className="font-sans font-medium text-fg-2">{t.broker(broker.symbol ?? market.symbol)}</span>
          <span>
            {t.bid} <span className="text-fg-2">{fmtPrice(quote.price)}</span>
          </span>
          <span>
            {t.ask} <span className="text-fg-2">{fmtPrice(broker.ask)}</span>
          </span>
          <span>
            {t.spread} <span className="text-fg-2">{broker.spread.toFixed(2)}</span>
          </span>
        </p>
      )}

      {/* Language and account: far end of the first row */}
      {/* On phones this moves up beside the brand, so the first row is brand + controls. */}
      <div className="ml-auto flex items-center gap-1.5 max-md:-order-1 sm:gap-3">
        <LanguageToggle />
        <AccountButton />
      </div>

      {/* Trend in one line; takes its own row when the bar runs out of room */}
      <p className="min-w-0 flex-1 basis-80 text-sm text-fg-2">
        <span className="font-semibold text-fg">{t.trend[market.trend.kind] ?? market.trend.label}.</span>{" "}
        {market.trend.range ? t.trendSummary(market.trend.range, market.trend.ema50) : market.trend.summary}
      </p>
    </header>
  );
}

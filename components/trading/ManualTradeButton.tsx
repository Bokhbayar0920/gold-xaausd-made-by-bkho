"use client";

/**
 * Manual "Buy (Авах)" / "Sell (Зарах)" under a "Buy now / Sell now" card. Opens the same review
 * dialog as the setup's Trade button (TradeDialog): the order goes through POST /api/trade with
 * `manual: "buy" | "sell"`, at market, with that card's stop loss and take profit 1 (taken from
 * the server's own signal, never from the browser), at the size picked in the lot selector.
 *
 * Only the trading account sees it (TRADING_ALLOWED_EMAILS; the server checks again on every
 * request). When MT5 can't take orders, it stays visible but disabled and says why.
 */
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import type { TradingMode } from "@/lib/signal/modes";
import type { Strategy } from "@/lib/signal/strategy";
import { TradeDialog } from "./TradeButton";
import { useTrading } from "./TradingProvider";

export function ManualTradeButton({
  side,
  lots,
  getSignalParams,
}: {
  side: "buy" | "sell";
  /** The lot selector's size (0.01 / 0.10 / 1.00): the dialog starts with it. */
  lots: number;
  getSignalParams: () => { shift: number | null; spot: number | null; tradingMode: TradingMode; strategy?: Strategy };
}) {
  const { broker, openBrokerSettings } = useTrading();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const data = broker.status === "ready" ? broker.data : null;
  if (broker.status === "signed-out" || (data && !data.allowed)) return null;

  const buy = side === "buy";
  const Arrow = buy ? ArrowUpRight : ArrowDownRight;
  let note: string | null = null;
  let onClick = () => setOpen(true);
  if (broker.status === "loading") note = t.trade.checking;
  else if (broker.status === "error") note = broker.error;
  else if (data && !data.ready) {
    note = data.message;
    onClick = openBrokerSettings;
  }
  const disabled = broker.status !== "ready" || !data?.configured;

  return (
    <div className="mt-5">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          "flex min-h-11 w-full items-center justify-center gap-2 rounded-lg text-sm font-bold tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          buy ? "bg-bull text-bull-ink hover:bg-bull/90" : "bg-bear text-white hover:bg-bear/90",
        )}
      >
        <Arrow aria-hidden className="size-4" strokeWidth={2.5} />
        {t.trade.manualButton(buy, lots.toFixed(2))}
      </button>
      <p className="mt-1.5 text-2xs text-fg-3">{note ?? t.trade.manualHint}</p>
      {open && data?.ready && (
        <TradeDialog
          manual={side}
          defaultLots={Math.min(lots, data.maxLots)}
          maxLots={data.maxLots}
          symbol={data.symbol}
          pinRequired={data.pinRequired === true}
          getSignalParams={getSignalParams}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

"use client";

import { ArrowDownRight, ArrowUpRight, CircleCheck, CircleX, LoaderCircle, TriangleAlert, X, Zap } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { toast } from "@/components/ui/Toaster";
import { cn } from "@/lib/cn";
import { readDailyLoss } from "@/components/dashboard/RiskSettings";
import { DAILY_LOSS_HEADER } from "@/lib/mt5-api";
import { fitToBudget } from "@/lib/sizing-input";
import { fmtPrice, fmtUsd } from "@/lib/format";
import type { TradeConfirmResponse, TradePreviewResponse, TradeRequest } from "@/lib/trading-api";
import type { TradingMode } from "@/lib/signal/modes";
import type { Strategy } from "@/lib/signal/strategy";
import type { ActiveSetup } from "@/lib/signal/setups/types";
import { useTrading } from "./TradingProvider";

interface TradeButtonProps {
  /** The locked setup: the only thing this button can trade. */
  setup: ActiveSetup;
  /** Default size: the position size selected on the dashboard. */
  lots: number;
  /** The risk agent's lot size for the user's balance and risk %; preferred over `lots` when given. */
  recommendedLots?: number;
  /** The user's risk budget in $ for this trade (from position sizing), checked against the real order. */
  riskBudget?: number;
  /** The same shift and live spot the dashboard uses for the signal. */
  getSignalParams: () => { shift: number | null; spot: number | null; tradingMode: TradingMode; strategy?: Strategy };
}

/**
 * "Trade now" for the locked setup. Opens a review step showing the exact
 * market order the server will send (the setup's fixed stop and target);
 * nothing is placed until the user confirms.
 */
export function TradeButton({ setup, lots, recommendedLots, riskBudget, getSignalParams }: TradeButtonProps) {
  const { broker, openBrokerSettings } = useTrading();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  const data = broker.status === "ready" ? broker.data : null;
  // The bridge trades the owner's MT5 account: everyone else doesn't see the button at all.
  if (broker.status === "signed-out" || (data && !data.allowed)) return null;
  const isBuy = setup.side === "long";

  // For the owner the button is always visible, so it never silently disappears: when it
  // can't be used, it's disabled and says why.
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
          "flex w-full items-center justify-center gap-2 rounded-md py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          isBuy ? "bg-bull text-bull-ink hover:bg-bull/90" : "bg-bear text-white hover:bg-bear/90",
        )}
      >
        <Zap aria-hidden className="size-4" />
        {t.trade.button(isBuy)}
      </button>
      {note && <p className="mt-2 text-xs text-fg-3">{note}</p>}
      {open && data?.ready && (
        <TradeDialog
          setup={setup}
          defaultLots={Math.min(recommendedLots ?? lots, data.maxLots)}
          maxLots={data.maxLots}
          riskBudget={riskBudget}
          symbol={data.symbol}
          pinRequired={data.pinRequired === true}
          getSignalParams={getSignalParams}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/** The user's Max daily drawdown (RiskSettings): the server refuses new orders once today's loss reaches it. */
const limitHeader = (): Record<string, string> => ({ [DAILY_LOSS_HEADER]: String(readDailyLoss()) });

/** The translation for the codes the dictionary covers (null: the server's own message is the text). */
const translated = (codes: Record<string, string | null>, code: string) => codes[code] ?? null;

type Step =
  | { kind: "setup" }
  | { kind: "review"; preview: TradePreviewResponse; key: string }
  | { kind: "result"; result: TradeConfirmResponse };

/**
 * Review and place one order: the locked setup (`setup`), or a manual Buy/Sell from a
 * "Buy now / Sell now" card (`manual`: that card's stop loss and take profit 1, computed on
 * the server). Preview first (MT5 checks margin and stops, nothing is sent), then confirm,
 * with the trade PIN when the server requires one. The result also shows as a toast.
 */
export function TradeDialog({
  setup,
  manual,
  defaultLots,
  maxLots,
  riskBudget,
  symbol,
  pinRequired = false,
  getSignalParams,
  onClose,
}: {
  setup?: ActiveSetup;
  manual?: "buy" | "sell";
  defaultLots: number;
  maxLots: number;
  riskBudget?: number;
  symbol: string;
  pinRequired?: boolean;
  getSignalParams: () => { shift: number | null; spot: number | null; tradingMode: TradingMode; strategy?: Strategy };
  onClose: () => void;
}) {
  const { call } = useTrading();
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [lots, setLots] = useState(String(defaultLots));
  const [step, setStep] = useState<Step>({ kind: "setup" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; code: string } | null>(null);
  const [pin, setPin] = useState("");
  // Synchronous guard: two clicks a few ms apart both run before React re-renders the disabled button.
  const inFlight = useRef(false);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const request = (mode: TradeRequest["mode"], extra: Partial<TradeRequest> = {}): TradeRequest => ({
    mode,
    ...(setup ? { setupId: setup.id } : { manual }),
    orderType: "market",
    lots: Number(lots),
    ...getSignalParams(),
    ...extra,
  });

  const review = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const res = await call<TradePreviewResponse>("/api/trade", { method: "POST", headers: limitHeader(), body: JSON.stringify(request("preview")) });
    inFlight.current = false;
    setBusy(false);
    if ("data" in res) setStep({ kind: "review", preview: res.data, key: crypto.randomUUID() });
    else setError({ message: res.error, code: res.code });
  };

  const confirm = async (preview: TradePreviewResponse, key: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const res = await call<TradeConfirmResponse>("/api/trade", {
      method: "POST",
      headers: limitHeader(),
      body: JSON.stringify(
        request("confirm", { idempotencyKey: key, previewed: preview.order, ...(preview.seal ? { seal: preview.seal } : {}), ...(pinRequired ? { pin } : {}) }),
      ),
    });
    inFlight.current = false;
    setBusy(false);
    if ("data" in res) {
      setStep({ kind: "result", result: res.data });
      const r = res.data;
      const placed = r.status === "placed";
      toast({
        kind: placed ? "success" : "error",
        title: placed ? t.trade.toastPlaced(isBuy, String(preview.order.volume)) : r.status === "failed" ? t.trade.toastUnknown : t.trade.toastRejected,
        body: [r.message, r.orderId ? `#${r.orderId}` : ""].filter(Boolean).join(" "),
      });
    } else {
      setError({ message: res.error, code: res.code });
      if (res.code.startsWith("PIN_")) setPin("");
      else toast({ kind: "error", title: t.trade.toastFailed, body: res.error });
      if (res.code === "LEVELS_CHANGED" || res.code === "PRICE_MOVED" || res.code === "SEAL_EXPIRED") setStep({ kind: "setup" });
    }
  };

  const isBuy = setup ? setup.side === "long" : manual === "buy";
  const Dir = isBuy ? ArrowUpRight : ArrowDownRight;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && !busy && ref.current?.close()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-0 text-fg backdrop:bg-canvas/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold">
            <Dir aria-hidden className={cn("size-5", isBuy ? "text-bull" : "text-bear")} />
            {isBuy ? "Buy" : "Sell"} {symbol}
          </h2>
          <button type="button" onClick={() => ref.current?.close()} disabled={busy} aria-label="Close" className="-m-1 rounded p-1 text-fg-3 hover:text-fg">
            <X aria-hidden className="size-4" />
          </button>
        </div>

        {step.kind === "setup" && (
          <div className="mt-4 space-y-4">
            <p className="text-xs leading-relaxed text-fg-2">{manual ? t.trade.manualNote : t.trade.setupNote}</p>
            <div>
              <label htmlFor={`${titleId}-lots`} className="text-xs text-fg-2">
                Size in lots <span className="text-fg-3">(your limit: {maxLots})</span>
              </label>
              <input
                id={`${titleId}-lots`}
                type="number"
                step="0.01"
                min="0.01"
                max={maxLots}
                value={lots}
                onChange={(e) => setLots(e.target.value)}
                className="num mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-base text-fg outline-none focus:border-focus sm:text-sm"
              />
            </div>
            <button
              type="button"
              onClick={review}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-fg py-2 text-sm font-semibold text-canvas hover:bg-fg/90 disabled:opacity-70"
            >
              {busy && <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />}
              {busy ? "Checking with your broker…" : "Review order"}
            </button>
          </div>
        )}

        {step.kind === "review" && (
          <div className="mt-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-fg-3">Order</dt>
              <dd className="text-right text-fg">{isBuy ? "Buy" : "Sell"} at market</dd>
              <dt className="text-fg-3">Size</dt>
              <dd className="num text-right text-fg">{step.preview.order.volume} lot</dd>
              <dt className="text-fg-3">Price now</dt>
              <dd className="num text-right text-fg">{fmtPrice(step.preview.order.referencePrice)}</dd>
              <dt className="text-fg-3">Stop loss</dt>
              <dd className="num text-right text-bear">{fmtPrice(step.preview.order.stopLoss)}</dd>
              <dt className="text-fg-3">Take profit</dt>
              <dd className="num text-right text-bull">{fmtPrice(step.preview.order.takeProfit)}</dd>
              <dt className="text-fg-3">Loss if stopped</dt>
              <dd className="num text-right text-bear">−{fmtUsd(step.preview.order.riskAmount)}</dd>
              <dt className="text-fg-3">Gain at target</dt>
              <dd className="num text-right text-bull">+{fmtUsd(step.preview.order.rewardAmount)}</dd>
              <dt className="text-fg-3">{t.trade.rr}</dt>
              <dd className={cn("num text-right", step.preview.order.rewardAmount >= 2 * step.preview.order.riskAmount ? "text-fg" : "text-risk")}>
                {(step.preview.order.rewardAmount / step.preview.order.riskAmount).toFixed(2)} : 1
              </dd>
              <dt className="text-fg-3">Margin (MT5 check)</dt>
              <dd className="num text-right text-fg-2">
                {fmtUsd(step.preview.check.margin)} <span className="text-fg-3">of {fmtUsd(step.preview.check.marginFreeAfter + step.preview.check.margin)} free</span>
              </dd>
              <dt className="text-fg-3">Account</dt>
              <dd className={cn("text-right text-xs font-semibold uppercase", step.preview.accountMode === "real" ? "text-bear" : "text-fg-2")}>
                {step.preview.accountMode}
              </dd>
              {riskBudget !== undefined && (
                <>
                  <dt className="text-fg-3">Your risk budget</dt>
                  <dd className="num text-right text-fg-2">{fmtUsd(riskBudget)}</dd>
                </>
              )}
            </dl>
            <BudgetCheck
              order={step.preview.order}
              budget={riskBudget}
              maxLots={maxLots}
              onResize={(n) => {
                setLots(String(n));
                setStep({ kind: "setup" });
              }}
            />
            <p className="mt-4 flex gap-2 rounded-md bg-risk/10 p-3 text-xs leading-relaxed text-fg-2">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-risk" />
              This places an order on the MT5 account logged in on this machine
              {step.preview.accountMode === "real" ? ", with real money" : ""}. Levels are adjusted to your broker&apos;s price (
              {step.preview.order.offset >= 0 ? "+" : "−"}
              {Math.abs(step.preview.order.offset).toFixed(2)}). Amounts assume a USD account.
            </p>
            {pinRequired && (
              <div className="mt-4">
                <label htmlFor={`${titleId}-pin`} className="text-xs text-fg-2">
                  {t.trade.pin}
                </label>
                <input
                  id={`${titleId}-pin`}
                  type="password"
                  autoComplete="off"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && pin.length >= 4 && !busy && confirm(step.preview, step.key)}
                  className="num mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-base tracking-widest text-fg outline-none focus:border-focus sm:text-sm"
                />
                <p className="mt-1 text-2xs text-fg-3">{t.trade.pinHint}</p>
              </div>
            )}
            <div className="mt-4 flex gap-2">
              <button type="button" disabled={busy} onClick={() => setStep({ kind: "setup" })} className="rounded-md border border-line-strong px-4 py-2 text-sm text-fg-2 hover:text-fg">
                Back
              </button>
              <button
                type="button"
                disabled={busy || (pinRequired && pin.length < 4)}
                onClick={() => confirm(step.preview, step.key)}
                className={cn(
                  "flex flex-1 items-center justify-center gap-2 rounded-md py-2 text-sm font-semibold disabled:opacity-70",
                  isBuy ? "bg-bull text-bull-ink hover:bg-bull/90" : "bg-bear text-white hover:bg-bear/90",
                )}
              >
                {busy && <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />}
                {busy ? "Placing order…" : `Place ${isBuy ? "buy" : "sell"} order`}
              </button>
            </div>
          </div>
        )}

        {step.kind === "result" && <TradeResult result={step.result} onDone={() => ref.current?.close()} />}

        {error && (
          <div role="alert" className="mt-4 text-sm text-bear">
            <p className="flex gap-2">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {translated(t.trade.codes, error.code) ? (
                <span>
                  {translated(t.trade.codes, error.code)}
                  {/* The server's words stay as detail: they carry the numbers (today's loss, the limit). */}
                  <span className="mt-0.5 block text-xs text-fg-3">{error.message}</span>
                </span>
              ) : (
                error.message
              )}
            </p>
          </div>
        )}
      </div>
    </dialog>
  );
}

/**
 * The lot size was planned from the setup's entry and a 100 oz contract. The broker's preview
 * prices the real order: a fill away from the entry, or a contract that isn't 100 oz, can lose
 * more than the budget at the stop. Say so, and offer the size that fits.
 */
function BudgetCheck({
  order,
  budget,
  maxLots,
  onResize,
}: {
  order: TradePreviewResponse["order"];
  budget?: number;
  maxLots: number;
  onResize: (lots: number) => void;
}) {
  if (budget === undefined) return null;
  const { over, perLot, fit } = fitToBudget(order.riskAmount, order.volume, budget, maxLots);
  if (!over) return null;
  return (
    <div role="alert" className="mt-4 rounded-md border border-bear/40 bg-bear/10 p-3 text-xs leading-relaxed text-fg-2">
      <p className="flex gap-2">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-bear" />
        <span>
          This order loses {fmtUsd(order.riskAmount)} if stopped, more than your {fmtUsd(budget)} budget
          {": the order is measured from today's price and your broker's contract, not the setup's entry."}
        </span>
      </p>
      {fit >= 0.01 ? (
        <button type="button" onClick={() => onResize(fit)} className="mt-2 font-medium text-fg underline-offset-2 hover:underline">
          Resize to {fit.toFixed(2)} lot (loses about {fmtUsd(perLot * fit)} if stopped)
        </button>
      ) : (
        <p className="mt-2 text-fg">Even the minimum 0.01 lot loses {fmtUsd(perLot * 0.01)} here. Consider skipping this trade.</p>
      )}
    </div>
  );
}

function TradeResult({ result, onDone }: { result: TradeConfirmResponse; onDone: () => void }) {
  const { t } = useI18n();
  const placed = result.status === "placed";
  // A rejection the dictionary knows (e.g. paused by the kill switch) is shown translated.
  const known = !placed && result.code ? translated(t.trade.codes, result.code) : null;
  const unknown = result.status === "failed" || result.status === "submitting";
  const Icon = placed ? CircleCheck : unknown ? TriangleAlert : CircleX;
  const heading = placed ? "Order placed." : unknown ? "Result unknown." : "Order rejected.";
  // Skip the broker's message when it only repeats the heading.
  const detail = result.message && result.message.trim() !== heading ? ` ${result.message}` : "";
  return (
    <div className="mt-4 text-sm">
      <p className={cn("flex gap-2", placed ? "text-bull" : unknown ? "text-risk" : "text-bear")}>
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          {heading}
          {known ? ` ${known}` : detail}
        </span>
      </p>
      {known && detail && <p className="mt-1 text-xs text-fg-3">{detail.trim()}</p>}
      {result.orderId && <p className="num mt-2 text-xs text-fg-3">MT5 order #{result.orderId}</p>}
      {result.duplicate && <p className="mt-2 text-xs text-fg-3">This confirmation was already processed; nothing new was sent.</p>}
      {unknown && <p className="mt-2 text-xs text-fg-2">Open your MT5 terminal and check before placing another order.</p>}
      <button type="button" onClick={onDone} className="mt-4 w-full rounded-md border border-line-strong py-2 text-sm text-fg hover:bg-raised">
        Done
      </button>
    </div>
  );
}

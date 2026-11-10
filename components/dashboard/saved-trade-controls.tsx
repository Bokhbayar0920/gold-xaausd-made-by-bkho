"use client";

/**
 * Save and Close for trades watched in the background for their TP / SL (hooks/useSavedTrades.ts).
 * Shared by the Active trades panel and the position calculator.
 */
import { BellPlus, X } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { SaveOutcome, SavedTrades } from "@/hooks/useSavedTrades";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { MAX_OPEN_TRADES, type SavedTrade } from "@/lib/user-trades";

/**
 * Saves a trade; the result stays next to the button until the levels change (the parent's key).
 * `disabled`: shown but not usable yet (the parent says what's missing).
 */
export function SaveTradeButton({ label, onSave, disabled = false }: { label: string; onSave: () => Promise<SaveOutcome>; disabled?: boolean }) {
  const { t } = useI18n();
  const s = t.saved;
  const [state, setState] = useState<"idle" | "saving" | SaveOutcome>("idle");
  const message =
    state === "saved"
      ? s.savedOk
      : state === "already"
        ? s.already
        : state === "limit"
          ? s.tooMany(MAX_OPEN_TRADES)
          : state === "premium"
            ? s.premium
            : state === "failed"
              ? s.saveFailed
              : "";
  const good = state === "saved" || state === "already";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button
        type="button"
        disabled={disabled || state === "saving"}
        onClick={async () => {
          setState("saving");
          setState(await onSave());
        }}
        className="inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2.5 py-1.5 text-xs font-medium text-fg hover:border-focus disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line"
      >
        <BellPlus aria-hidden className="size-3.5" />
        {state === "saving" ? s.saving : label}
      </button>
      <span aria-live="polite" className={cn("text-xs empty:hidden", good ? "text-bull" : "text-bear")}>
        {message}
      </span>
    </div>
  );
}

/** Close by hand, after a confirmation: the background check stops watching it. */
export function CloseTradeButton({ trade, price, close }: { trade: SavedTrade; price: number; close: SavedTrades["close"] }) {
  const { t } = useI18n();
  const s = t.saved;
  const [step, setStep] = useState<"idle" | "confirm" | "closing" | "failed">("idle");
  const side = trade.side === "long" ? t.trades.long : t.trades.short;

  if (step === "confirm" || step === "closing") {
    return (
      <div role="group" aria-label={s.closeConfirm} className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-fg-2">{s.closeConfirm}</span>
        <button
          type="button"
          disabled={step === "closing"}
          onClick={async () => {
            setStep("closing");
            setStep((await close(trade.id, price)) ? "idle" : "failed");
          }}
          className="rounded-md border border-bear/50 bg-bear/10 px-2 py-1 font-medium text-bear disabled:opacity-60"
        >
          {s.closeYes}
        </button>
        <button type="button" onClick={() => setStep("idle")} className="rounded-md border border-line px-2 py-1 text-fg-2 hover:text-fg">
          {s.closeNo}
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-label={s.closeLabel(side, fmtPrice(trade.entry))}
        onClick={() => setStep("confirm")}
        className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-fg-2 hover:text-fg"
      >
        <X aria-hidden className="size-3.5" />
        {s.close}
      </button>
      {step === "failed" && (
        <span role="alert" className="text-xs text-bear">
          {s.closeFailed}
        </span>
      )}
    </div>
  );
}

"use client";

/**
 * "Close" on one MT5 position: two taps (Close → Close now), then POST /api/mt5/close-position.
 * The idempotency key is made once per confirmed close and kept for retries, so pressing again
 * after a dropped connection can't close anything twice. Owner only (the route checks).
 */
import { LoaderCircle, X } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useTrading } from "@/components/trading/TradingProvider";
import { cn } from "@/lib/cn";
import type { ClosePositionResponse } from "@/lib/mt5-api";

export function ClosePositionButton({ ticket, onDone }: { ticket: string; onDone: () => void }) {
  const { t } = useI18n();
  const a = t.trades;
  const { call } = useTrading();
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef<string | null>(null);

  const close = async () => {
    key.current ??= crypto.randomUUID();
    setStep("busy");
    setNote(null);
    const res = await call<ClosePositionResponse>("/api/mt5/close-position", {
      method: "POST",
      body: JSON.stringify({ ticket, idempotencyKey: key.current }),
    });
    if ("data" in res && res.data.ok) {
      setNote({ ok: true, text: a.closed });
      key.current = null;
      onDone();
    } else {
      // Keep the key: a retry of the same close returns its first result.
      setNote({ ok: false, text: "error" in res ? res.error : res.data.message });
    }
    setStep("idle");
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {note && <span className={cn("text-2xs", note.ok ? "text-bull" : "text-bear")}>{note.text}</span>}
      {step === "confirm" ? (
        <>
          <span className="num text-2xs text-fg-2">{a.closeConfirm(ticket)}</span>
          <button type="button" onClick={() => setStep("idle")} className="rounded-md px-2 py-1 text-2xs text-fg-3 hover:text-fg">
            {a.closeKeep}
          </button>
          <button
            type="button"
            onClick={() => void close()}
            className="rounded-md border border-bear/50 bg-bear/15 px-2 py-1 text-2xs font-semibold text-bear hover:bg-bear/25"
          >
            {a.closeNow}
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={step === "busy"}
          onClick={() => setStep("confirm")}
          aria-label={a.closeLabel(ticket)}
          className="inline-flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 text-2xs text-fg-2 hover:border-bear/50 hover:text-bear disabled:opacity-50"
        >
          {step === "busy" ? <LoaderCircle aria-hidden className="size-3 motion-safe:animate-spin" /> : <X aria-hidden className="size-3" />}
          {step === "busy" ? a.closing : a.close}
        </button>
      )}
    </div>
  );
}

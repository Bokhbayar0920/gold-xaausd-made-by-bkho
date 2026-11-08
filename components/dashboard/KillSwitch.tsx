"use client";

/**
 * Emergency stop for the owner's MT5 account: close every XAUUSD position at
 * market, cancel pending orders, and pause Gold Desk's trading until resumed
 * (POST /api/mt5/emergency-stop, then /api/mt5/resume). Both ask for
 * confirmation in a modal whose default button is Cancel.
 *
 * One idempotency key per confirmation: it's kept while a request fails (a
 * retry after a dropped connection can't close twice) and dropped once the
 * server has answered. The last result also stays in the section after the
 * dialog closes.
 */
import { CircleCheck, CirclePause, CirclePlay, CircleX, LoaderCircle, OctagonX, TriangleAlert } from "lucide-react";
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useTrading } from "@/components/trading/TradingProvider";
import type { LivePositionsState } from "@/hooks/useLivePositions";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { fmtMoney, fmtUtcStamp, pnlTone } from "@/lib/format-money";
import type { Dict } from "@/lib/i18n/dictionary";
import type { EmergencyStopRequest, EmergencyStopResponse, ResumeResponse } from "@/lib/mt5-api";

type K = Dict["desk"]["kill"];
type Open = null | "stop" | "resume";
/** A failure: the translated summary, with the server's own (English) text as detail. */
type Failure = { summary: string; detail: string };

function FailureText({ failure }: { failure: Failure }) {
  return (
    <span>
      {failure.summary}
      {failure.detail && <span className="mt-0.5 block text-xs text-fg-3">{failure.detail}</span>}
    </span>
  );
}

export const KillSwitch = memo(function KillSwitch({ state, className }: { state: LivePositionsState; className?: string }) {
  const { t } = useI18n();
  const k = t.desk.kill;
  // The broker status says "paused" while halted, so it's refreshed after a stop or resume too.
  const { call, refresh: refreshBroker } = useTrading();
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [result, setResult] = useState<EmergencyStopResponse | null>(null);
  const [last, setLast] = useState<EmergencyStopResponse | null>(null);
  const [announce, setAnnounce] = useState("");
  const inFlight = useRef(false);
  const stopKey = useRef<string | null>(null);

  const { data, refresh } = state;
  const halt = data?.halt;
  const unreachable = state.error !== null && (data === null || state.stale);

  const openStop = () => {
    stopKey.current ??= crypto.randomUUID();
    setFailure(null);
    setResult(null);
    setOpen("stop");
  };
  const openResume = () => {
    setFailure(null);
    setOpen("resume");
  };
  /** The native dialog closed (button, Esc, backdrop): mirror it in React state. */
  const closed = () => {
    setOpen(null);
    setResult(null);
    setFailure(null);
  };

  const stop = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    const body: EmergencyStopRequest = { confirm: "CLOSE_ALL", idempotencyKey: stopKey.current ?? crypto.randomUUID() };
    stopKey.current = body.idempotencyKey;
    const res = await call<EmergencyStopResponse>("/api/mt5/emergency-stop", { method: "POST", body: JSON.stringify(body) });
    inFlight.current = false;
    setBusy(false);
    if ("data" in res) {
      stopKey.current = null;
      setResult(res.data);
      setLast(res.data);
      setAnnounce(summary(res.data, k));
    } else {
      // Keep the key: the request may have reached MT5, and a retry with it can't close twice.
      setFailure({ summary: k.error, detail: res.error });
      setAnnounce(k.error);
    }
    refresh();
    void refreshBroker();
  };

  const resume = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    const res = await call<ResumeResponse>("/api/mt5/resume", { method: "POST" });
    inFlight.current = false;
    setBusy(false);
    if ("data" in res) setOpen(null);
    else {
      setFailure({ summary: k.resumeError, detail: res.error });
      setAnnounce(k.resumeError);
    }
    refresh();
    void refreshBroker();
  };

  return (
    <section aria-label={k.button} className={cn("flex flex-col gap-3 px-4 pt-1 pb-4 sm:px-5", className)}>
      {/* Mounted from the start so screen readers announce what's put in it. */}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      {halt?.halted && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-bear/50 bg-bear/10 px-3 py-2.5">
          <div className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm text-bear">
            <CirclePause aria-hidden className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-semibold">{k.paused(halt.since ? fmtUtcStamp(halt.since) : "—")}</p>
              <p className="mt-0.5 text-xs text-fg-2">{k.pausedNote}</p>
              {halt.reason && <p className="mt-0.5 text-xs text-fg-3">{k.reason(halt.reason)}</p>}
              {!halt.persisted && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-risk">
                  <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {k.notPersisted}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={openResume}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line-strong bg-raised px-4 text-sm font-medium text-fg hover:bg-raised/70 disabled:opacity-60 sm:min-h-9"
          >
            <CirclePlay aria-hidden className="size-4 text-bull" />
            {k.resume}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          onClick={openStop}
          disabled={busy}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-bear px-5 text-sm font-bold tracking-wide text-white uppercase shadow-lg ring-1 shadow-bear/30 ring-bear/50 hover:bg-bear/90 disabled:opacity-60 sm:w-auto"
        >
          <OctagonX aria-hidden className="size-5" />
          {k.button}
        </button>
        <p className="min-w-0 flex-1 basis-56 text-xs text-fg-3">{k.hint}</p>
      </div>

      {last && open === null && (
        <div className="rounded-lg border border-line bg-frame px-3 py-2.5">
          <h3 className="text-xs font-medium text-fg-2">{k.last}</h3>
          <div className="mt-1.5">
            <StopResult result={last} currency={data?.currency ?? "USD"} k={k} />
          </div>
        </div>
      )}

      {open === "stop" && (
        <ConfirmDialog
          k={k}
          title={k.title}
          tone="danger"
          busy={busy}
          failure={failure}
          confirmLabel={failure ? k.retry : k.confirm}
          workingLabel={k.working}
          onConfirm={stop}
          onClosed={closed}
          done={result !== null}
        >
          {result ? (
            <StopResult result={result} currency={data?.currency ?? "USD"} k={k} />
          ) : (
            <>
              <p className="text-sm leading-relaxed text-fg-2">
                {!data
                  ? k.unknown
                  : data.positions.length + data.orders.length === 0
                    ? k.nothingOpen
                    : k.body(data.positions.length, data.orders.length)}
              </p>
              {unreachable && (
                <p className="mt-3 flex items-start gap-2 text-xs text-risk">
                  <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {k.unreachable}
                </p>
              )}
              <p className="mt-3 text-xs text-fg-3">{k.slippage}</p>
            </>
          )}
        </ConfirmDialog>
      )}

      {open === "resume" && (
        <ConfirmDialog
          k={k}
          title={k.resumeTitle}
          tone="neutral"
          busy={busy}
          failure={failure}
          confirmLabel={k.resumeConfirm}
          workingLabel={k.resuming}
          onConfirm={resume}
          onClosed={closed}
          done={false}
        >
          <p className="text-sm leading-relaxed text-fg-2">{k.resumeBody}</p>
        </ConfirmDialog>
      )}
    </section>
  );
});

const summary = (r: EmergencyStopResponse, k: K) => (r.remaining === 0 ? (r.duplicate ? k.duplicate : k.done) : k.remaining(r.remaining));

function StopResult({ result, currency, k }: { result: EmergencyStopResponse; currency: string; k: K }) {
  const clean = result.remaining === 0;
  return (
    <div>
      <p className={cn("flex items-start gap-2 text-sm font-medium", clean ? "text-bull" : "text-risk")}>
        {clean ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" /> : <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
        {summary(result, k)}
      </p>
      {/* The server's own words (English): kept as detail, they carry the broker's reason. */}
      {result.message && <p className="mt-1 text-xs text-fg-3">{result.message}</p>}
      {result.results.length > 0 && (
        <>
          <h4 className="mt-3 text-xs font-medium text-fg-2">{k.results}</h4>
          <ul className="mt-1 max-h-60 overflow-y-auto text-xs">
            {result.results.map((r) => (
              <li key={`${r.kind}-${r.ticket}`} className="flex items-start justify-between gap-3 border-t border-line py-1.5">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-1.5">
                    {r.ok ? <CircleCheck aria-hidden className="size-3.5 shrink-0 text-bull" /> : <CircleX aria-hidden className="size-3.5 shrink-0 text-bear" />}
                    <span className="text-fg-2">
                      {r.kind === "position" ? k.position : k.order} <span className="num">#{r.ticket}</span>
                    </span>
                    <span className={r.ok ? "text-fg-3" : "text-bear"}>· {r.ok ? (r.kind === "position" ? k.closed : k.cancelled) : k.failed}</span>
                  </span>
                  {!r.ok && <span className="mt-0.5 block text-fg-3">{r.message}</span>}
                </span>
                {r.ok && (
                  <span className="num shrink-0 text-right">
                    {r.price !== undefined && <span className="block text-fg-2">{fmtPrice(r.price)}</span>}
                    {r.profit !== undefined && <span className={cn("block", pnlTone(r.profit))}>{fmtMoney(r.profit, currency, true)}</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ConfirmDialog({
  k,
  title,
  tone,
  busy,
  failure,
  confirmLabel,
  workingLabel,
  done,
  onConfirm,
  onClosed,
  children,
}: {
  k: K;
  title: string;
  tone: "danger" | "neutral";
  busy: boolean;
  failure: Failure | null;
  confirmLabel: string;
  workingLabel: string;
  /** The action finished: only a Close button remains. */
  done: boolean;
  onConfirm: () => void;
  /** The native dialog closed; the parent drops it from state. */
  onClosed: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const busyRef = useRef(busy);
  useLayoutEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // showModal focuses the first focusable element (the heading, which is focusable for the busy
    // state below); the safe default is Cancel.
    cancelRef.current?.focus();
  }, []);

  // The buttons disable while the request runs: keep focus inside the dialog, on its heading.
  useEffect(() => {
    if (busy) headingRef.current?.focus();
  }, [busy]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      aria-busy={busy}
      onClose={() => {
        // Chrome can close a modal on a second Esc without a cancel event: while the request
        // runs, put it straight back. Otherwise mirror the close in React state.
        if (busyRef.current) ref.current?.showModal();
        else onClosed();
      }}
      onCancel={(e) => busy && e.preventDefault()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-0 text-fg backdrop:bg-canvas/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-5">
        <h2 ref={headingRef} id={titleId} tabIndex={-1} className="flex items-start gap-2 text-base font-semibold outline-none">
          {tone === "danger" ? (
            <OctagonX aria-hidden className="mt-0.5 size-5 shrink-0 text-bear" />
          ) : (
            <CirclePlay aria-hidden className="mt-0.5 size-5 shrink-0 text-bull" />
          )}
          {title}
        </h2>
        <div id={bodyId} className="mt-3">
          {children}
        </div>
        <div role="alert">
          {failure && (
            <p className="mt-4 flex items-start gap-2 text-sm text-bear">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <FailureText failure={failure} />
            </p>
          )}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {done ? (
            <button
              type="button"
              autoFocus
              onClick={() => ref.current?.close()}
              className="min-h-11 rounded-md border border-line-strong px-4 text-sm text-fg hover:bg-raised sm:min-h-9"
            >
              {k.close}
            </button>
          ) : (
            <>
              <button
                ref={cancelRef}
                type="button"
                disabled={busy}
                onClick={() => ref.current?.close()}
                className="min-h-11 rounded-md border border-line-strong px-4 text-sm text-fg-2 hover:text-fg disabled:opacity-60 sm:min-h-9"
              >
                {k.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onConfirm}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-semibold disabled:opacity-70 sm:min-h-9",
                  tone === "danger" ? "bg-bear text-white hover:bg-bear/90" : "bg-bull text-bull-ink hover:bg-bull/90",
                )}
              >
                {busy && <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />}
                {busy ? workingLabel : confirmLabel}
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

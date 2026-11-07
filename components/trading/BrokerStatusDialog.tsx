"use client";

import { CircleCheck, Clock, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fmtUsd } from "@/lib/format";
import { useTrading } from "./TradingProvider";

/**
 * Read-only view of the local MT5 connection. There's nothing to link: the
 * bridge talks to the terminal on this machine, already logged in.
 */
export function BrokerStatusDialog({ onClose }: { onClose: () => void }) {
  const { broker, refresh } = useTrading();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [checking, setChecking] = useState(false);
  const data = broker.status === "ready" ? broker.data : null;

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const recheck = async () => {
    setChecking(true);
    await refresh();
    setChecking(false);
  };

  const tone = data?.ready ? "text-bull" : data?.allowed ? "text-risk" : "text-fg-2";
  const Icon = data?.ready ? CircleCheck : data?.allowed ? Clock : TriangleAlert;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-0 text-fg backdrop:bg-canvas/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-base font-semibold">
            MT5 connection
          </h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="-m-1 rounded p-1 text-fg-3 hover:text-fg">
            <X aria-hidden className="size-4" />
          </button>
        </div>

        {broker.status === "loading" && <p className="mt-4 text-sm text-fg-3">Checking the bridge…</p>}
        {broker.status === "error" && <p className="mt-4 text-sm text-risk">{broker.error}</p>}

        {data && (
          <div className="mt-4 rounded-md border border-line p-4 text-sm">
            <p className={cn("flex gap-2", tone)}>
              <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
              {data.message}
            </p>

            {data.account && (
              <dl className="mt-3 grid grid-cols-2 gap-y-1 text-xs">
                <dt className="text-fg-3">Account</dt>
                <dd className="num text-fg">
                  {data.account.login}{" "}
                  <span className={cn("ml-1 rounded px-1 py-px font-sans text-2xs uppercase", data.account.mode === "real" ? "bg-bear/15 text-bear" : "bg-raised text-fg-2")}>
                    {data.account.mode}
                  </span>
                </dd>
                <dt className="text-fg-3">Server</dt>
                <dd className="text-fg">{data.account.server}</dd>
                <dt className="text-fg-3">Equity</dt>
                <dd className="num text-fg">
                  {fmtUsd(data.account.equity)} {data.account.currency !== "USD" && data.account.currency}
                </dd>
                <dt className="text-fg-3">Free margin</dt>
                <dd className="num text-fg">{fmtUsd(data.account.marginFree)}</dd>
                <dt className="text-fg-3">Symbol / max size</dt>
                <dd className="num text-fg">
                  {data.symbol} / {data.maxLots} lot
                </dd>
              </dl>
            )}

            {data.allowed && !data.connected && (
              <div className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-fg-2">
                <p className="font-medium text-fg">To connect:</p>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  <li>Open MetaTrader 5, log in, and switch on Algo Trading.</li>
                  <li>
                    Start the bridge: <code className="num text-fg">python python_bridge/main.py</code>
                  </li>
                  <li>Check that BRIDGE_TOKEN in python_bridge/.env matches MT5_BRIDGE_TOKEN in .env.local.</li>
                </ol>
              </div>
            )}

            {data.allowed && (
              <button
                type="button"
                onClick={recheck}
                disabled={checking}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-md border border-line-strong py-1.5 text-sm text-fg hover:bg-raised disabled:opacity-60"
              >
                <RefreshCw aria-hidden className={cn("size-3.5", checking && "motion-safe:animate-spin")} />
                Check again
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}

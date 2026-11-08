"use client";

/**
 * Account balance and risk per trade: the inputs for the risk agent's lot
 * size. A full-width strip under the trading-mode switch. Values are kept in
 * localStorage ("gold-desk:sizing") and sent with each signal request as
 * headers (see hooks/useSignal.ts), never stored on the server.
 *
 * The balance starts empty: no lot size is asked for until a valid one is
 * entered. While either field is invalid, sizing pauses (no stale size is
 * shown for a number the field no longer displays). The signal refetches
 * only after the value has been still for a moment (useDebounced).
 */
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useDeskAccess } from "@/hooks/useDeskAccess";
import { InfoTip } from "@/components/ui/InfoTip";
import { cn } from "@/lib/cn";
import { DAILY_LOSS_LIMITS } from "@/lib/mt5-api";
import { SIZING_LIMITS } from "@/lib/signal/agents/risk";
import { parseBalance, parseRisk, validBalance, validRisk } from "@/lib/sizing-input";
import type { SizingInput } from "@/lib/types";

const STORAGE_KEY = "gold-desk:sizing";
/** Same limits as the server's validation (parseSizing), from one place. */
const { minRiskPercent: RISK_MIN, maxRiskPercent: RISK_MAX } = SIZING_LIMITS;
export const DEFAULT_RISK = 1;

/** What's saved: the balance may be missing (not entered yet). */
export interface SavedSizing {
  balance: number | null;
  riskPercent: number;
}


/** The saved inputs, or the defaults (no balance, 1%). Safe to call in a useState initializer (client only). */
export function readSizing(): SavedSizing {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { balance: null, riskPercent: DEFAULT_RISK };
    const saved = JSON.parse(raw) as Partial<SavedSizing>;
    return {
      balance: typeof saved.balance === "number" && validBalance(saved.balance) ? saved.balance : null,
      riskPercent: typeof saved.riskPercent === "number" && validRisk(saved.riskPercent) ? saved.riskPercent : DEFAULT_RISK,
    };
  } catch {
    return { balance: null, riskPercent: DEFAULT_RISK };
  }
}

/** The stored object as-is (it also carries `maxDailyLoss`, which SavedSizing leaves out). */
function readStored(): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeStored(value: Record<string, unknown>) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private mode: the values last until reload.
  }
}

function writeSizing(value: SavedSizing) {
  writeStored({ ...readStored(), ...value });
}

/* ── Max daily drawdown ─────────────────────────────────────────────────────
 * Saved next to the sizing inputs (same key, field `maxDailyLoss`). Sent with
 * every /api/trade request (X-Max-Daily-Loss); the server refuses new orders
 * once today's account loss reaches it. Kept out of SavedSizing so changing it
 * doesn't refetch the signal. */

const DAILY_LOSS_EVENT = "gold-desk:daily-loss";
const { min: LOSS_MIN, max: LOSS_MAX, default: LOSS_DEFAULT } = DAILY_LOSS_LIMITS;
export const validDailyLoss = (n: number) => Number.isFinite(n) && n >= LOSS_MIN && n <= LOSS_MAX;

/** The saved Max daily drawdown in %, or the default (5%) when none is saved. Client only. */
export function readDailyLoss(): number {
  const v = readStored().maxDailyLoss;
  return typeof v === "number" && validDailyLoss(v) ? v : LOSS_DEFAULT;
}

function writeDailyLoss(n: number) {
  writeStored({ ...readStored(), maxDailyLoss: n });
  window.dispatchEvent(new Event(DAILY_LOSS_EVENT));
}

function subscribeDailyLoss(onChange: () => void) {
  window.addEventListener(DAILY_LOSS_EVENT, onChange);
  window.addEventListener("storage", onChange); // other tabs
  return () => {
    window.removeEventListener(DAILY_LOSS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** The saved Max daily drawdown (%), live: updates when the field (or another tab) changes it. */
export function useDailyLoss(): number {
  return useSyncExternalStore(subscribeDailyLoss, readDailyLoss, () => LOSS_DEFAULT);
}

/** The request input, or null until a valid balance exists. */
export const toSizingInput = (s: SavedSizing): SizingInput | null =>
  s.balance === null ? null : { balance: s.balance, riskPercent: s.riskPercent };

/** `value`, once it has stopped changing for `ms`. Compared by `key`, so equal objects don't restart the timer. */
export function useDebounced<T>(value: T, key: string, ms = 600): T {
  const [settled, setSettled] = useState({ value, key });
  useEffect(() => {
    if (key === settled.key) return;
    const id = window.setTimeout(() => setSettled({ value, key }), ms);
    return () => window.clearTimeout(id);
    // `value` travels with `key`; re-running on a new object with the same key would only restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return settled.value;
}

// minimumFractionDigits keeps older Safari (< 15.4) from throwing on maximumFractionDigits: 0.
export const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: n < 100 ? 2 : 0,
  }).format(n);

interface RiskSettingsProps {
  value: SavedSizing;
  /** `active`: both fields are valid right now. When false, the dashboard pauses sizing. */
  onChange: (value: SavedSizing, active: boolean) => void;
  className?: string;
}

export function RiskSettings({ value, onChange, className }: RiskSettingsProps) {
  const { t } = useI18n();
  const z = t.sizing;
  const ids = { balance: useId(), risk: useId(), balanceErr: useId(), riskErr: useId() };
  // The text as typed: "10,000" stays "10,000" while the parsed number goes up.
  const [balanceText, setBalanceText] = useState(value.balance === null ? "" : value.balance.toLocaleString("en-US"));
  const [riskText, setRiskText] = useState(String(value.riskPercent));
  const [lossText, setLossText] = useState(() => String(readDailyLoss()));
  const lossId = useId();
  const lossErrId = useId();
  // The daily limit only matters to someone who can trade from here (sticky, like the desk).
  const canTrade = useDeskAccess();
  // Another tab changed the limit: show its value (this tab's own edits come through onChange).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setLossText(String(readDailyLoss()));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const balance = parseBalance(balanceText);
  const risk = parseRisk(riskText);
  const balanceBad = balance !== null && !validBalance(balance);
  const riskBad = !validRisk(risk);
  const lossBad = !validDailyLoss(parseRisk(lossText));

  /** Save what's valid; report whether sizing should run (both fields valid, a balance entered). */
  const update = (nextBalanceText: string, nextRiskText: string) => {
    const b = parseBalance(nextBalanceText);
    const r = parseRisk(nextRiskText);
    const bOk = b === null || validBalance(b);
    const rOk = validRisk(r);
    // Keep the last good values in storage (a typo shouldn't wipe them), but don't size from them.
    const saved: SavedSizing = {
      balance: b === null ? null : bOk ? b : value.balance,
      riskPercent: rOk ? r : value.riskPercent,
    };
    writeSizing(saved);
    onChange(saved, bOk && rOk);
  };

  const riskAmount = balance !== null && !balanceBad && !riskBad ? (balance * risk) / 100 : null;
  const input =
    "num w-full rounded-md border bg-raised px-3 py-2 text-base text-fg outline-none focus:border-focus sm:py-1.5 sm:text-sm";

  return (
    <section aria-label={z.label} className={cn("col-span-full flex flex-wrap items-start gap-x-5 gap-y-3 bg-frame px-4 py-3 sm:px-5", className)}>
      <span className="flex items-center gap-1.5 pt-0 text-xs font-medium text-fg-2 sm:pt-7">
        {z.label}
        <InfoTip term={z.label}>{z.tip}</InfoTip>
      </span>

      <div className={cn("grid w-full grid-cols-2 gap-3 sm:w-auto", canTrade ? "sm:grid-cols-[11rem_9rem_10rem]" : "sm:grid-cols-[11rem_9rem]")}>
        <div className="min-w-0">
          <label htmlFor={ids.balance} className="text-2xs text-fg-3">
            {z.balance}
          </label>
          <div className="relative mt-1">
            <span aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-fg-3">
              $
            </span>
            <input
              id={ids.balance}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="10,000"
              value={balanceText}
              onChange={(e) => {
                setBalanceText(e.target.value);
                update(e.target.value, riskText);
              }}
              onBlur={() => {
                if (balance !== null && validBalance(balance)) setBalanceText(balance.toLocaleString("en-US"));
              }}
              aria-invalid={balanceBad}
              aria-describedby={ids.balanceErr}
              className={cn(input, "pl-6", balanceBad ? "border-bear" : "border-line")}
            />
          </div>
          {/* Always present, so screen readers announce the error when it appears. */}
          <p id={ids.balanceErr} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
            {balanceBad ? z.balanceError : ""}
          </p>
        </div>

        <div className="min-w-0">
          <label htmlFor={ids.risk} className="text-2xs text-fg-3">
            {z.risk}
          </label>
          <div className="relative mt-1">
            {/* Text, not type="number": no accidental mouse-wheel changes, and a decimal comma works. */}
            <input
              id={ids.risk}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={riskText}
              onChange={(e) => {
                setRiskText(e.target.value);
                update(balanceText, e.target.value);
              }}
              aria-invalid={riskBad}
              aria-describedby={ids.riskErr}
              className={cn(input, "pr-7", riskBad ? "border-bear" : "border-line")}
            />
            <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-fg-3">
              %
            </span>
          </div>
          <p id={ids.riskErr} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
            {riskBad ? z.riskError(String(RISK_MIN), String(RISK_MAX)) : ""}
          </p>
        </div>

        {canTrade && (
          <div className="min-w-0">
            <label htmlFor={lossId} className="flex items-center gap-1 text-2xs text-fg-3">
              {z.dailyLoss}
              <InfoTip term={z.dailyLoss}>{z.dailyLossTip}</InfoTip>
            </label>
            <div className="relative mt-1">
              <input
                id={lossId}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={lossText}
                onChange={(e) => {
                  setLossText(e.target.value);
                  const n = parseRisk(e.target.value);
                  // A typo keeps the last good limit in force rather than switching it off.
                  if (validDailyLoss(n)) writeDailyLoss(n);
                }}
                aria-invalid={lossBad}
                aria-describedby={lossErrId}
                className={cn(input, "pr-7", lossBad ? "border-bear" : "border-line")}
              />
              <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-fg-3">
                %
              </span>
            </div>
            <p id={lossErrId} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
              {lossBad ? z.dailyLossError(String(LOSS_MIN), String(LOSS_MAX)) : ""}
            </p>
          </div>
        )}
      </div>

      {/* Not a live region: it changes on every keystroke. The lot size itself is announced in the card. */}
      <p className="min-w-0 flex-1 basis-56 text-xs text-fg-3 sm:pt-7">
        {riskAmount !== null ? <span className="text-fg-2">{z.hint(money(riskAmount))}</span> : z.needBalance}
      </p>
    </section>
  );
}

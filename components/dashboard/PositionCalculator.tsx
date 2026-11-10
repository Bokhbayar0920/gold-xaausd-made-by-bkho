"use client";

/**
 * Position size & risk calculator, under the setup cards.
 *
 *   Risk: a share of the balance (the same balance and risk % as the sizing strip, edited
 *         from either place) or a fixed dollar amount (kept on this device only).
 *   Levels: entry and stop filled from the active setup, or from a pending setup the user
 *         picks, and editable. "Custom" keeps whatever is typed. While the user hasn't
 *         edited them, they follow the setup's levels as the signal refreshes.
 *   Result: lib/position-calculator.ts. Lots round down to 0.01, the same rule as the
 *         risk agent's recommended size, and the 1:2 / 1:3 targets are priced from the stop.
 *
 * Pure arithmetic in the browser: it works signed out too (no setup levels, only Custom).
 */
import { Calculator, RotateCcw, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import type { LockedSetup } from "@/hooks/useLockedSetup";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { calculatePosition } from "@/lib/position-calculator";
import { SIZING_LIMITS } from "@/lib/signal/agents/risk";
import type { PendingSetup } from "@/lib/signal/setups/types";
import { parseBalance, parsePrice, parseRisk, validBalance, validRisk } from "@/lib/sizing-input";
import { writeSizing, type SavedSizing } from "./RiskSettings";
import { SideBadge } from "./trade-cards";

const STORAGE_KEY = "gold-desk:calculator";
const CUSTOM = "custom";
const RISK_PRESETS = [0.5, 1, 2];

type RiskMode = "percent" | "fixed";

interface SavedCalculator {
  mode: RiskMode;
  fixed: number | null;
}

function readCalculator(): SavedCalculator {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<SavedCalculator>;
    return {
      mode: saved.mode === "fixed" ? "fixed" : "percent",
      fixed: typeof saved.fixed === "number" && validBalance(saved.fixed) ? saved.fixed : null,
    };
  } catch {
    return { mode: "percent", fixed: null };
  }
}

function writeCalculator(value: SavedCalculator) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private mode: the values last until reload.
  }
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number) => usd.format(n);
const amountText = (n: number | null) => (n === null ? "" : n.toLocaleString("en-US"));
/** Levels as typed into the fields: 2 decimals, no grouping commas to trip over while editing. */
const levelText = (n: number) => n.toFixed(2);

/** A setup whose levels can fill the calculator. */
interface Source {
  id: string;
  label: string;
  entry: number;
  stop: number;
}

interface PositionCalculatorProps {
  /** The setup locked on this device (signed in). */
  locked: LockedSetup | null;
  /** Pending setups with levels (signed in); empty otherwise. */
  pending: PendingSetup[];
  /** Live price: the entry for Custom when nothing has been typed. */
  price: number;
  /** Balance and risk %, shared with the sizing strip. */
  sizing: SavedSizing;
  onSizingChange: (value: SavedSizing) => void;
  className?: string;
}

export function PositionCalculator({ locked, pending, price, sizing, onSizingChange, className }: PositionCalculatorProps) {
  const { t } = useI18n();
  const c = t.calculator;
  const ids = {
    balance: useId(),
    risk: useId(),
    entry: useId(),
    stop: useId(),
    riskErr: useId(),
    balanceErr: useId(),
    entryErr: useId(),
    stopErr: useId(),
  };

  const sources: Source[] = [
    ...(locked ? [{ id: locked.id, label: c.sourceActive, entry: locked.levels.entry, stop: locked.levels.stopLoss }] : []),
    ...pending.map((p) => ({
      id: p.id,
      label: c.sourcePending(p.tf, p.side === "long" ? t.trades.long : t.trades.short),
      entry: p.levels.entry,
      stop: p.levels.stopLoss,
    })),
  ];
  // null: follow the first source (the active setup, else the top pending one).
  const [choice, setChoice] = useState<string | null>(null);
  const current = choice === CUSTOM ? null : (sources.find((s) => s.id === choice) ?? sources[0] ?? null);

  // Entry and stop as typed. `edited`: changed by hand, so a signal refresh leaves them alone.
  const [entryText, setEntryText] = useState(() => levelText(current?.entry ?? price));
  const [stopText, setStopText] = useState(() => (current ? levelText(current.stop) : ""));
  const [edited, setEdited] = useState(false);
  const [synced, setSynced] = useState(current);
  if (current !== synced && (current?.id !== synced?.id || current?.entry !== synced?.entry || current?.stop !== synced?.stop)) {
    setSynced(current);
    if (current && (current.id !== synced?.id || !edited)) {
      setEntryText(levelText(current.entry));
      setStopText(levelText(current.stop));
      setEdited(false);
    }
  }
  const resetLevels = () => {
    if (!current) return;
    setEntryText(levelText(current.entry));
    setStopText(levelText(current.stop));
    setEdited(false);
  };
  const pick = (id: string) => {
    setChoice(id);
    if (id === CUSTOM) {
      if (entryText.trim() === "") setEntryText(levelText(price));
      return;
    }
    const s = sources.find((x) => x.id === id);
    if (s) {
      setEntryText(levelText(s.entry));
      setStopText(levelText(s.stop));
      setEdited(false);
    }
  };

  // Risk: % of the shared balance, or a fixed amount.
  const [saved, setSaved] = useState(readCalculator);
  const [fixedText, setFixedText] = useState(() => amountText(saved.fixed));
  const setMode = (mode: RiskMode) => {
    const next = { ...saved, mode };
    setSaved(next);
    writeCalculator(next);
  };

  // Balance and risk % as typed; they follow edits made in the sizing strip.
  const [balanceText, setBalanceText] = useState(() => amountText(sizing.balance));
  const [riskText, setRiskText] = useState(() => String(sizing.riskPercent));
  const [shown, setShown] = useState(sizing);
  if (shown !== sizing) {
    setShown(sizing);
    if (sizing.balance !== shown.balance && parseBalance(balanceText) !== sizing.balance) setBalanceText(amountText(sizing.balance));
    if (sizing.riskPercent !== shown.riskPercent && parseRisk(riskText) !== sizing.riskPercent) setRiskText(String(sizing.riskPercent));
  }
  /** Shares a valid balance or risk % (an empty balance clears it); a typo stays local. */
  const share = (next: Partial<SavedSizing>) => {
    const value = { ...sizing, ...next };
    writeSizing(value);
    onSizingChange(value);
  };

  const balance = parseBalance(balanceText);
  const risk = parseRisk(riskText);
  const fixed = parseBalance(fixedText);
  const entry = parsePrice(entryText);
  const stop = parsePrice(stopText);

  const balanceOk = balance !== null && validBalance(balance);
  const balanceBad = balance !== null && !validBalance(balance);
  const riskBad = !validRisk(risk);
  const fixedBad = fixed !== null && !validBalance(fixed);
  const entryBad = entry !== null && !(entry > 0);
  const stopBad = stop !== null && !(stop > 0);

  const riskAmount =
    saved.mode === "percent" ? (balanceOk && !riskBad ? (balance * risk) / 100 : null) : fixed !== null && !fixedBad ? fixed : null;
  const result = riskAmount !== null && entry !== null && stop !== null ? calculatePosition(riskAmount, entry, stop) : null;
  const sameLevels = entry !== null && stop !== null && entry > 0 && stop > 0 && Math.abs(entry - stop) < 0.01;
  const emptyMessage = sameLevels ? c.sameLevels : saved.mode === "percent" && !balanceOk ? c.needBalance : c.needInputs;

  const input =
    "num w-full rounded-md border bg-raised px-3 py-2 text-base text-fg outline-none focus:border-focus sm:py-1.5 sm:text-sm";
  const chip = (on: boolean, small = false) =>
    cn(
      "rounded-md border transition-colors motion-reduce:transition-none",
      small ? "px-2 py-0.5 text-2xs" : "px-2.5 py-1 text-xs",
      on ? "border-focus bg-raised text-fg" : "border-line text-fg-3 hover:text-fg-2",
    );

  return (
    <Panel
      id="position-calculator"
      title={
        <span className="inline-flex items-center gap-2">
          <Calculator aria-hidden className="size-4 text-fg-3" />
          {c.title}
          <InfoTip term={c.title}>{c.tip}</InfoTip>
        </span>
      }
      bodyClassName="px-4 pb-5 sm:px-5"
      className={className}
    >
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Inputs */}
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xs text-fg-3">{c.source}</span>
            {sources.map((s) => (
              <button key={s.id} type="button" aria-pressed={current?.id === s.id} onClick={() => pick(s.id)} className={chip(current?.id === s.id)}>
                {s.label}
              </button>
            ))}
            <button type="button" aria-pressed={current === null} onClick={() => pick(CUSTOM)} className={chip(current === null)}>
              {c.sourceCustom}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor={ids.balance} className="text-2xs text-fg-3">
                {t.sizing.balance}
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
                    const b = parseBalance(e.target.value);
                    if (b === null || validBalance(b)) share({ balance: b });
                  }}
                  onBlur={() => balanceOk && setBalanceText(amountText(balance))}
                  aria-invalid={balanceBad}
                  aria-describedby={ids.balanceErr}
                  className={cn(input, "pl-6", balanceBad ? "border-bear" : "border-line")}
                />
              </div>
              <p id={ids.balanceErr} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
                {balanceBad ? t.sizing.balanceError : ""}
              </p>
            </div>

            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={ids.risk} className="text-2xs text-fg-3">
                  {saved.mode === "percent" ? c.riskPercent : c.fixedAmount}
                </label>
                <div role="group" aria-label={c.riskBy} className="flex gap-1">
                  {(["percent", "fixed"] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={saved.mode === m} onClick={() => setMode(m)} className={chip(saved.mode === m, true)}>
                      {m === "percent" ? c.modePercent : c.modeFixed}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative mt-1">
                {saved.mode === "percent" ? (
                  <>
                    <input
                      id={ids.risk}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={riskText}
                      onChange={(e) => {
                        setRiskText(e.target.value);
                        const r = parseRisk(e.target.value);
                        if (validRisk(r)) share({ riskPercent: r });
                      }}
                      aria-invalid={riskBad}
                      aria-describedby={ids.riskErr}
                      className={cn(input, "pr-7", riskBad ? "border-bear" : "border-line")}
                    />
                    <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-fg-3">
                      %
                    </span>
                  </>
                ) : (
                  <>
                    <span aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-fg-3">
                      $
                    </span>
                    <input
                      id={ids.risk}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="100"
                      value={fixedText}
                      onChange={(e) => {
                        setFixedText(e.target.value);
                        const f = parseBalance(e.target.value);
                        if (f === null || validBalance(f)) {
                          const next = { ...saved, fixed: f };
                          setSaved(next);
                          writeCalculator(next);
                        }
                      }}
                      aria-invalid={fixedBad}
                      aria-describedby={ids.riskErr}
                      className={cn(input, "pl-6", fixedBad ? "border-bear" : "border-line")}
                    />
                  </>
                )}
              </div>
              <p id={ids.riskErr} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
                {saved.mode === "percent"
                  ? riskBad
                    ? t.sizing.riskError(String(SIZING_LIMITS.minRiskPercent), String(SIZING_LIMITS.maxRiskPercent))
                    : ""
                  : fixedBad
                    ? c.fixedError
                    : ""}
              </p>
              {saved.mode === "percent" && (
                <div className="mt-1.5 flex gap-1.5">
                  {RISK_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={risk === p}
                      onClick={() => {
                        setRiskText(String(p));
                        share({ riskPercent: p });
                      }}
                      className={cn(chip(risk === p, true), "num")}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              )}
            </div>

            {(
              [
                { key: "entry", id: ids.entry, err: ids.entryErr, label: c.entry, text: entryText, set: setEntryText, bad: entryBad },
                { key: "stop", id: ids.stop, err: ids.stopErr, label: c.stop, text: stopText, set: setStopText, bad: stopBad },
              ] as const
            ).map((f) => (
              <div key={f.key} className="min-w-0">
                <label htmlFor={f.id} className="text-2xs text-fg-3">
                  {f.label}
                </label>
                <input
                  id={f.id}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="4,084.25"
                  value={f.text}
                  onChange={(e) => {
                    f.set(e.target.value);
                    setEdited(true);
                    // Typed with no setup shown: stay on Custom, so a setup appearing later doesn't overwrite it.
                    if (!current) setChoice(CUSTOM);
                  }}
                  aria-invalid={f.bad}
                  aria-describedby={f.err}
                  className={cn(input, "mt-1", f.bad ? "border-bear" : "border-line")}
                />
                <p id={f.err} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
                  {f.bad ? c.priceError : ""}
                </p>
              </div>
            ))}
          </div>

          <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-fg-3">
            {result && (
              <span className="inline-flex items-center gap-2">
                <SideBadge side={result.side} />
                {result.side === "long" ? c.sideLong : c.sideShort}
              </span>
            )}
            {current && edited && (
              <button type="button" onClick={resetLevels} className="inline-flex items-center gap-1 text-fg-2 underline-offset-2 hover:underline">
                <RotateCcw aria-hidden className="size-3.5" />
                {c.reset}
              </button>
            )}
          </div>
        </div>

        {/* Result */}
        <div className="min-w-0">
          {result && riskAmount !== null ? (
            <div className="space-y-3">
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line">
                <div className="bg-raised/40 p-3">
                  <dt className="text-2xs text-fg-3">{c.lotSize}</dt>
                  <dd className="num mt-0.5 text-2xl font-semibold text-fg">{t.sizing.lot(result.lots.toFixed(2))}</dd>
                  <dd className="num mt-0.5 text-2xs text-fg-3">{c.lotExact(result.exactLots.toFixed(4))}</dd>
                </div>
                <div className="bg-raised/40 p-3">
                  <dt className="text-2xs text-fg-3">{c.totalRisk}</dt>
                  <dd className={cn("num mt-0.5 text-lg font-semibold", result.belowMinimum ? "text-risk" : "text-bear")}>{money(result.actualRisk)}</dd>
                  {balanceOk && (
                    <dd className="num mt-0.5 text-2xs text-fg-3">{c.ofBalance(((result.actualRisk / balance) * 100).toFixed(2))}</dd>
                  )}
                </div>
                <div className="bg-raised/40 p-3">
                  <dt className="text-2xs text-fg-3">{c.profit2}</dt>
                  <dd className="num mt-0.5 text-lg font-semibold text-bull">+{money(result.targets[0].profit)}</dd>
                </div>
                <div className="bg-raised/40 p-3">
                  <dt className="text-2xs text-fg-3">{c.slDistance}</dt>
                  <dd className="num mt-0.5 text-base font-semibold text-fg sm:text-lg">
                    {c.slValue(money(result.stopDistance), String(result.stopPips))}
                  </dd>
                </div>
              </dl>

              {result.belowMinimum && (
                <p role="alert" className="flex items-start gap-2 rounded-lg border border-risk/40 bg-risk/10 px-3 py-2 text-xs text-risk">
                  <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  {c.belowMinimum(money(result.actualRisk), money(riskAmount))}
                </p>
              )}
              {result.capped && <p className="text-xs text-risk">{t.sizing.capped}</p>}

              <table className="w-full text-sm">
                <caption className="pb-1.5 text-left text-2xs text-fg-3">{c.targetsTitle}</caption>
                <tbody className="divide-y divide-line">
                  {result.targets.map((tp) => (
                    <tr key={tp.rr}>
                      <th scope="row" className="py-1.5 text-left text-xs font-medium text-fg-2">
                        {c.target(tp.rr)}
                      </th>
                      <td className="num py-1.5 text-right text-fg">{fmtPrice(tp.price)}</td>
                      <td className="num py-1.5 text-right text-bull">
                        <span className="sr-only">{c.profit} </span>+{money(tp.profit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-3">{emptyMessage}</p>
          )}
          <p className="mt-3 text-2xs text-fg-3">{c.pipNote}</p>
        </div>
      </div>
    </Panel>
  );
}

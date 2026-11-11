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
 * With alert access (Premium), "Save as active trade" stores the levels for the background
 * TP / SL check (hooks/useSavedTrades.ts); the trade then shows in Active trades.
 */
import { Calculator, CircleCheck, CircleX, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { PIP, calculatePosition, entryCutoffs, evaluateLateEntry, type LateEntry, type LateStatus } from "@/lib/position-calculator";
import { SIZING_LIMITS } from "@/lib/signal/agents/risk";
import type { SavedTrades } from "@/hooks/useSavedTrades";
import type { ChartLevels } from "./PriceChart";
import type { ActiveSetup, PendingSetup } from "@/lib/signal/setups/types";
import { parseBalance, parsePrice, parseRisk, validBalance, validRisk } from "@/lib/sizing-input";
import { writeSizing, type SavedSizing } from "./RiskSettings";
import { SaveTradeButton } from "./saved-trade-controls";
import { LiveDot, SideBadge } from "./trade-cards";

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
  target: number;
}

/** The price fields as typed. */
interface Levels {
  entry: string;
  stop: string;
  target: string;
}

const fromSource = (s: Source): Levels => ({ entry: levelText(s.entry), stop: levelText(s.stop), target: levelText(s.target) });
const sameLevels = (a: Source | null, b: Source | null) =>
  a?.id === b?.id && a?.entry === b?.entry && a?.stop === b?.stop && a?.target === b?.target;
/** R:R shown with 2 decimals, rounded down so 1.499 never reads as an "Optimal" 1.50. */
const rrText = (rr: number) => (Math.floor(rr * 100 + 1e-9) / 100).toFixed(2);

interface PositionCalculatorProps {
  /** The verdict's setup (signed in): the first source. */
  current: ActiveSetup | null;
  /** Every setup running now (signed in): each is a source too. */
  running: ActiveSetup[];
  /** Pending setups with levels (signed in); empty otherwise. */
  pending: PendingSetup[];
  /** Live price: the entry for Custom when nothing has been typed, and for a late entry. */
  price: number;
  /** Balance and risk %, shared with the sizing strip. */
  sizing: SavedSizing;
  onSizingChange: (value: SavedSizing) => void;
  /** Saving trades for TP / SL alerts; null when signed out or without alert access. */
  tradeStore: SavedTrades | null;
  /** Signed in without alert access: say that saving is Premium. */
  premiumHint: boolean;
  /**
   * The levels to draw on the chart (entry, stop, target; each only while valid), or null when this
   * panel has no plan of its own: an untouched Custom default (entry = live price, no stop or target).
   * Called again on every change, and with null when the panel goes away.
   */
  onPlanChange?: (plan: ChartLevels | null) => void;
  className?: string;
}

export function PositionCalculator({ current: active, running, pending, price, sizing, onSizingChange, tradeStore, premiumHint, onPlanChange, className }: PositionCalculatorProps) {
  const { t } = useI18n();
  const c = t.calculator;
  const ids = {
    balance: useId(),
    risk: useId(),
    entry: useId(),
    stop: useId(),
    target: useId(),
    riskErr: useId(),
    balanceErr: useId(),
    entryErr: useId(),
    stopErr: useId(),
    targetErr: useId(),
  };

  const sources: Source[] = [
    ...(active
      ? [{ id: active.id, label: c.sourceActive, entry: active.levels.entry, stop: active.levels.stopLoss, target: active.levels.takeProfit }]
      : []),
    ...running
      .filter((r) => r.id !== active?.id)
      .map((r) => ({
        id: r.id,
        label: c.sourceRunning(r.tf, r.side === "long" ? t.trades.long : t.trades.short),
        entry: r.levels.entry,
        stop: r.levels.stopLoss,
        target: r.levels.takeProfit,
      })),
    ...pending.map((p) => ({
      id: p.id,
      label: c.sourcePending(p.tf, p.side === "long" ? t.trades.long : t.trades.short),
      entry: p.levels.entry,
      stop: p.levels.stopLoss,
      target: p.levels.takeProfit,
    })),
  ];
  // null: follow the first source (the active setup, else the top pending one).
  const [choice, setChoice] = useState<string | null>(null);
  const current = choice === CUSTOM ? null : (sources.find((s) => s.id === choice) ?? sources[0] ?? null);

  // Entry, stop and target as typed. `edited`: changed by hand, so a signal refresh leaves them alone.
  const [levels, setLevels] = useState<Levels>(() =>
    current ? fromSource(current) : { entry: levelText(price), stop: "", target: "" },
  );
  const [edited, setEdited] = useState(false);
  const [synced, setSynced] = useState(current);
  if (!sameLevels(current, synced)) {
    setSynced(current);
    if (current && (current.id !== synced?.id || !edited)) {
      setLevels(fromSource(current));
      setEdited(false);
    }
  }
  const edit = (key: keyof Levels, text: string) => {
    setLevels((l) => ({ ...l, [key]: text }));
    setEdited(true);
    // Typed with no setup shown: stay on Custom, so a setup appearing later doesn't overwrite it.
    if (!current) setChoice(CUSTOM);
  };
  const resetLevels = () => {
    if (!current) return;
    setLevels(fromSource(current));
    setEdited(false);
  };
  const pick = (id: string) => {
    setChoice(id);
    if (id === CUSTOM) {
      if (levels.entry.trim() === "") setLevels((l) => ({ ...l, entry: levelText(price) }));
      return;
    }
    const s = sources.find((x) => x.id === id);
    if (s) {
      setLevels(fromSource(s));
      setEdited(false);
    }
  };

  // Late entry: the entry follows the live price, and the plan is re-checked from there.
  const [live, setLive] = useState(false);
  const livePrice = Math.round(price * 100) / 100;

  // Risk: % of the shared balance, or a fixed amount.
  const [saved, setSaved] = useState(readCalculator);
  const [fixedText, setFixedText] = useState(() => amountText(saved.fixed));
  const setMode = (mode: RiskMode) => {
    const next = { ...saved, mode };
    setSaved(next);
    writeCalculator(next);
  };

  // Balance and risk %: the shared values (the sizing strip edits the same ones), shown and used
  // as they are, except while a field here is being typed in. That text is a draft: leaving the
  // field drops it, so a typo here can't leave this panel on a different balance than the strip
  // shows (it used to keep its own copy, which a mistyped entry could leave stuck on "enter your
  // balance").
  const [draft, setDraft] = useState<{ balance?: string; risk?: string }>({});
  const balanceText = draft.balance ?? amountText(sizing.balance);
  const riskText = draft.risk ?? String(sizing.riskPercent);
  const dropDraft = (key: "balance" | "risk") => setDraft(({ [key]: _, ...rest }) => rest);
  /** Shares a valid balance or risk % (an empty balance clears it); a typo stays local. */
  const share = (next: Partial<SavedSizing>) => {
    const value = { ...sizing, ...next };
    writeSizing(value);
    onSizingChange(value);
  };

  const balance = parseBalance(balanceText);
  const risk = parseRisk(riskText);
  const fixed = parseBalance(fixedText);
  const entry = live ? livePrice : parsePrice(levels.entry);
  const stop = parsePrice(levels.stop);
  const target = parsePrice(levels.target);

  const balanceOk = balance !== null && validBalance(balance);
  const balanceBad = balance !== null && !validBalance(balance);
  const riskBad = !validRisk(risk);
  const fixedBad = fixed !== null && !validBalance(fixed);
  const entryBad = entry !== null && !(entry > 0);
  const stopBad = stop !== null && !(stop > 0);
  const targetBad = target !== null && !(target > 0);

  // The plan at the live price: remaining R:R and whether it's still worth entering.
  const late = live && stop !== null && target !== null && !stopBad && !targetBad ? evaluateLateEntry(livePrice, stop, target) : null;

  const riskAmount =
    saved.mode === "percent" ? (balanceOk && !riskBad ? (balance * risk) / 100 : null) : fixed !== null && !fixedBad ? fixed : null;
  // Past the stop or the target there is no trade to size (and the stop would read as the other side).
  const result =
    riskAmount !== null && entry !== null && stop !== null && !late?.past ? calculatePosition(riskAmount, entry, stop, target) : null;
  // A target on the wrong side of the entry (a late entry reports that as its status instead).
  const targetWrong = !live && result !== null && target !== null && !targetBad && result.target === null;
  // How far the price may run before this plan stops being worth entering (from SL and TP alone).
  const cutoffs = stop !== null && target !== null && !stopBad && !targetBad && !targetWrong ? entryCutoffs(stop, target) : null;
  const atStop = entry !== null && stop !== null && entry > 0 && stop > 0 && Math.abs(entry - stop) < 0.01;
  // Past the stop or target, the late-entry badge says why there is nothing to size.
  // What stops a lot size (or saving), spelled out item by item. Never a single "enter your
  // balance" in place of the results: the lot size panel and Save stay, with this list above.
  const issues: string[] = [];
  if (saved.mode === "percent") {
    if (balance === null) issues.push(c.issue.balance);
    else if (balanceBad) issues.push(c.fieldError(t.sizing.balance, t.sizing.balanceError));
    if (riskBad) issues.push(c.fieldError(c.riskPercent, t.sizing.riskError(String(SIZING_LIMITS.minRiskPercent), String(SIZING_LIMITS.maxRiskPercent))));
  } else if (fixed === null) issues.push(c.issue.fixed);
  else if (fixedBad) issues.push(c.fieldError(c.fixedAmount, c.fixedError));
  if (!live) {
    if (entry === null) issues.push(c.issue.entry);
    else if (entryBad) issues.push(c.fieldError(c.entry, c.priceError));
  }
  if (stop === null) issues.push(c.issue.stop);
  else if (stopBad) issues.push(c.fieldError(c.stop, c.priceError));
  else if (atStop) issues.push(c.sameLevels);
  // Saving also needs a take profit beyond the entry (a late entry past a level shows its badge instead).
  if (tradeStore && !late?.past) {
    if (target === null) issues.push(c.issue.target);
    else if (targetBad) issues.push(c.fieldError(c.takeProfit, c.priceError));
    else if (targetWrong) issues.push(c.targetError);
  }
  // The stop distance alone needs only the two prices.
  const distance = entry !== null && stop !== null && !entryBad && !stopBad && !atStop ? Math.round(Math.abs(entry - stop) * 100) / 100 : null;
  const canSave = result !== null && result.target !== null && entry !== null && stop !== null && target !== null && !late?.past;

  // The plan on the chart: the entry line (blue) with the stop and target, following every edit,
  // the setup picked here and the live-price entry. Keyed on the values, so the chart only hears
  // about real changes.
  const planEntry = entry !== null && !entryBad ? entry : null;
  const planStop = stop !== null && !stopBad && !atStop ? stop : null;
  const planTarget = target !== null && !targetBad ? target : null;
  const hasPlan = planEntry !== null && (planStop !== null || planTarget !== null || edited || live);
  const planKey = hasPlan ? `${planEntry}|${planStop}|${planTarget}` : "";
  useEffect(() => {
    if (!onPlanChange) return;
    if (planKey === "") return onPlanChange(null);
    const [e, sl, tp] = planKey.split("|").map((v) => (v === "null" ? null : Number(v)));
    onPlanChange({ entry: e, stopLoss: sl, takeProfit: tp });
  }, [planKey, onPlanChange]);
  useEffect(() => () => onPlanChange?.(null), [onPlanChange]);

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
                    const text = e.target.value;
                    setDraft((d) => ({ ...d, balance: text }));
                    const b = parseBalance(text);
                    if (b === null || validBalance(b)) share({ balance: b });
                  }}
                  onBlur={() => dropDraft("balance")}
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
                        const text = e.target.value;
                        setDraft((d) => ({ ...d, risk: text }));
                        const r = parseRisk(text);
                        if (validRisk(r)) share({ riskPercent: r });
                      }}
                      onBlur={() => dropDraft("risk")}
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
                        dropDraft("risk");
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
                { key: "entry", id: ids.entry, err: ids.entryErr, label: c.entry, bad: entryBad, error: c.priceError },
                { key: "stop", id: ids.stop, err: ids.stopErr, label: c.stop, bad: stopBad, error: c.priceError },
                { key: "target", id: ids.target, err: ids.targetErr, label: c.takeProfit, bad: targetBad || targetWrong, error: targetBad ? c.priceError : c.targetError },
              ] as const
            ).map((f) => {
              const following = f.key === "entry" && live;
              return (
                <div key={f.key} className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor={f.id} className="text-2xs text-fg-3">
                      {f.label}
                    </label>
                    {following && <LiveDot label={c.liveEntry} />}
                  </div>
                  <input
                    id={f.id}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="4,084.25"
                    value={following ? levelText(price) : levels[f.key]}
                    readOnly={following}
                    onChange={(e) => edit(f.key, e.target.value)}
                    aria-invalid={f.bad}
                    aria-describedby={f.err}
                    className={cn(input, "mt-1", f.bad ? "border-bear" : following ? "border-bull/50 text-fg-2" : "border-line")}
                  />
                  <p id={f.err} aria-live="polite" className="mt-1 text-2xs text-bear empty:hidden">
                    {f.bad ? f.error : ""}
                  </p>
                </div>
              );
            })}

            {/* Late entry: re-check the plan from where the price is now. */}
            <div className="flex min-w-0 flex-col justify-center gap-1 sm:pt-4">
              <button
                type="button"
                role="switch"
                aria-checked={live}
                onClick={() => setLive((v) => !v)}
                className="inline-flex items-center gap-2.5 text-left text-xs text-fg-2"
              >
                <span
                  aria-hidden
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors motion-reduce:transition-none",
                    live ? "border-bull/60 bg-bull/30" : "border-line bg-raised",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 size-3.5 rounded-full bg-fg transition-[left] motion-reduce:transition-none",
                      live ? "left-[1.1rem]" : "left-0.5",
                    )}
                  />
                </span>
                {c.useLive}
              </button>
              {live && target === null && <p className="text-2xs text-fg-3">{c.needTarget}</p>}
            </div>
          </div>

          {cutoffs && (
            <div className="space-y-1 rounded-lg border border-line bg-raised/40 px-3 py-2 text-xs text-fg-2">
              <p className="flex items-start gap-2">
                <CircleX aria-hidden className="mt-0.5 size-3.5 shrink-0 text-bear" />
                <span>{c.cutoff(fmtPrice(cutoffs.cutoff))}</span>
              </p>
              <p className="flex items-start gap-2">
                <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-bull" />
                <span>{c.optimalCutoff(fmtPrice(cutoffs.optimal), cutoffs.side === "long")}</span>
              </p>
            </div>
          )}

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

        {/* Result: always the same panel, with "—" until there's a number, and what's missing above it. */}
        <div className="min-w-0 space-y-3">
          {late && <LateBadge late={late} />}
          {issues.length > 0 && (
            <div className="rounded-lg border border-risk/40 bg-risk/10 px-3 py-2 text-xs text-risk">
              <p className="flex items-center gap-2 font-semibold">
                <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
                {c.stillNeeded}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-fg-2 marker:text-risk">
                {issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line">
            <div className="bg-raised/40 p-3">
              <dt className="text-2xs text-fg-3">{c.lotSize}</dt>
              <dd className={cn("num mt-0.5 text-2xl font-semibold", result ? "text-fg" : "text-fg-3")}>
                {result ? t.sizing.lot(result.lots.toFixed(2)) : "—"}
              </dd>
              {result && <dd className="num mt-0.5 text-2xs text-fg-3">{c.lotExact(result.exactLots.toFixed(4))}</dd>}
            </div>
            <div className="bg-raised/40 p-3">
              <dt className="text-2xs text-fg-3">{c.totalRisk}</dt>
              <dd className={cn("num mt-0.5 text-lg font-semibold", !result ? "text-fg-3" : result.belowMinimum ? "text-risk" : "text-bear")}>
                {result ? money(result.actualRisk) : "—"}
              </dd>
              {result && balanceOk && (
                <dd className="num mt-0.5 text-2xs text-fg-3">{c.ofBalance(((result.actualRisk / balance) * 100).toFixed(2))}</dd>
              )}
            </div>
            <div className="bg-raised/40 p-3">
              <dt className="text-2xs text-fg-3">{c.profit2}</dt>
              <dd className={cn("num mt-0.5 text-lg font-semibold", result ? "text-bull" : "text-fg-3")}>
                {result ? `+${money(result.targets[0].profit)}` : "—"}
              </dd>
            </div>
            <div className="bg-raised/40 p-3">
              <dt className="text-2xs text-fg-3">{c.slDistance}</dt>
              <dd className={cn("num mt-0.5 text-base font-semibold sm:text-lg", distance !== null ? "text-fg" : "text-fg-3")}>
                {distance !== null ? c.slValue(money(distance), String(Math.round(distance / PIP))) : "—"}
              </dd>
            </div>
          </dl>

          {result && riskAmount !== null && result.belowMinimum && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-risk/40 bg-risk/10 px-3 py-2 text-xs text-risk">
              <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {c.belowMinimum(money(result.actualRisk), money(riskAmount))}
            </p>
          )}
          {result?.capped && <p className="text-xs text-risk">{t.sizing.capped}</p>}

          {result && (
            <table className="w-full text-sm">
              <caption className="pb-1.5 text-left text-2xs text-fg-3">{c.targetsTitle}</caption>
              <tbody className="divide-y divide-line">
                {result.target && (
                  <tr>
                    <th scope="row" className="py-1.5 text-left text-xs font-medium text-fg-2">
                      {c.yourTarget} <span className="num text-fg-3">1:{rrText(result.target.rr)}</span>
                    </th>
                    <td className="num py-1.5 text-right text-fg">{fmtPrice(result.target.price)}</td>
                    <td className="num py-1.5 text-right text-bull">
                      <span className="sr-only">{c.profit} </span>+{money(result.target.profit)}
                    </td>
                  </tr>
                )}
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
          )}

          {tradeStore ? (
            <SaveTradeButton
              // A fresh button (and message) for new levels; the live entry moving doesn't count.
              key={`${result?.side}|${live ? "live" : entry}|${stop}|${target}`}
              label={t.saved.save}
              disabled={!canSave}
              onSave={async () =>
                canSave
                  ? tradeStore.save({
                      side: result.side,
                      entry,
                      stopLoss: stop,
                      takeProfit: target,
                      lots: result.lots,
                      // Linked to the setup only while its levels are used as they are.
                      setupId: current && !edited && !live ? current.id : null,
                    })
                  : "failed"
              }
            />
          ) : (
            premiumHint && <p className="text-xs text-fg-3">{t.saved.premium}</p>
          )}
          <p className="text-2xs text-fg-3">{c.pipNote}</p>
        </div>
      </div>
    </Panel>
  );
}

const LATE_STYLE: Record<LateStatus, { tone: string; Icon: typeof CircleCheck }> = {
  optimal: { tone: "border-bull/40 bg-bull/10 text-bull", Icon: CircleCheck },
  reduced: { tone: "border-risk/40 bg-risk/10 text-risk", Icon: TriangleAlert },
  "too-late": { tone: "border-bear/40 bg-bear/10 text-bear", Icon: CircleX },
};

/** Late entry at the live price: Optimal, Reduced potential or Too late, with the R:R left. */
function LateBadge({ late }: { late: LateEntry }) {
  const { t } = useI18n();
  const c = t.calculator;
  const { tone, Icon } = LATE_STYLE[late.status];
  const copy = c.late[late.status];
  return (
    <div className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5", tone)}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 text-xs">
        <p className="flex flex-wrap items-baseline gap-x-2 font-semibold">
          {/* Announced when the verdict changes, not on every tick of the R:R. */}
          <span role="status">{copy.title}</span>
          {late.rr !== null && (
            <span className="num font-normal">
              {c.remainingRr} 1:{rrText(late.rr)}
            </span>
          )}
        </p>
        <p className="mt-0.5 text-fg-2">{late.past === "stop" ? c.pastStop : late.past === "target" ? c.pastTarget : copy.text}</p>
      </div>
    </div>
  );
}

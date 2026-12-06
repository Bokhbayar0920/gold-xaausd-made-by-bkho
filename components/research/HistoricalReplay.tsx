"use client";

import { useEffect, useState } from "react";
import { Panel } from "@/components/ui/Panel";
import { HistoricalJournal } from "./HistoricalJournal";

type Entry = { name: string; status: "available" | "missing"; reason?: string; value?: number | string | null; observedAt?: string; availableAt?: string; source?: string; limitations?: string[] };
type Frame = { step: number; total: number; clock: string; bars: { x: number; top: number; bottom: number; bodyTop: number; bodyBottom: number; rising: boolean }[]; categories: Record<string, Entry[]> };

const names: Record<string, string> = {
  "log-return-sd": "Log-return standard deviation", "mean-range-over-close": "Mean range / close", "autocorrelation-lag1": "Lag-1 return autocorrelation", "gaps-in-window": "Gaps in completed-candle window",
  DFII10: "10-year real yield (DFII10)", CPIAUCSL: "CPI-U index level (CPIAUCSL)", PAYEMS: "Nonfarm employment level (PAYEMS)", "FOMC-target-range": "Federal funds target range", DTWEXBGS: "Broad USD index (DTWEXBGS)",
  "CMX-gold-open-interest": "COMEX gold open interest", "CMX-gold-managed-money-long": "Managed-money long", "CMX-gold-managed-money-short": "Managed-money short", "CMX-gold-managed-money-spreading": "Managed-money spreading",
};
const date = (value?: string) => value ? value.replace("T", " ").replace(":00.000Z", " UTC") : "Unknown";
const format = (value: Entry["value"]) => typeof value === "number" ? Number.isInteger(value) ? value.toLocaleString("en-US") : String(Number(value.toPrecision(7))) : value ?? "Missing";
const groups = ["technical", "fundamental", "intermarket", "sentiment"] as const;
const groupTitle: Record<string, string> = { technical: "Completed-candle observations", fundamental: "Economic releases and real yield", intermarket: "Broad US dollar index", sentiment: "CFTC gold futures positioning" };
const sourceUrl = (row: Entry): string | null => {
  if (["DFII10", "CPIAUCSL", "PAYEMS", "DTWEXBGS"].includes(row.name)) return `https://alfred.stlouisfed.org/series/downloaddata?seid=${row.name}`;
  if (row.name === "FOMC-target-range") return "https://www.federalreserve.gov/monetarypolicy/files/monetary20191211a1.pdf";
  return row.limitations?.find((part) => part.startsWith("dated source page: "))?.slice("dated source page: ".length) ?? null;
};

export function HistoricalReplay() {
  const [step, setStep] = useState(0);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [playing, setPlaying] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const current = frame?.step === step ? frame : null;

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/research/historical?step=${step}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return response.json() as Promise<Frame>;
      })
      .then((next) => { setFrame(next); setState("ready"); })
      .catch(() => { if (!controller.signal.aborted) { setPlaying(false); setState("unavailable"); setFrame(null); } });
    return () => controller.abort();
  }, [step]);

  useEffect(() => {
    if (!playing || !current || step >= current.total - 1) return;
    const timer = window.setTimeout(() => setStep((current) => current + 1), 700);
    return () => window.clearTimeout(timer);
  }, [playing, current, step]);

  const advance = () => { if (current && step < current.total - 1) setStep(step + 1); };
  const reset = () => { setPlaying(false); setStep(0); };

  return (
    <>
    <Panel id="replay-heading" title="Guarded historical replay" className="mt-6" bodyClassName="px-4 pb-5 sm:px-5">
      <p className="mt-1 text-xs text-fg-3">The server verifies the approved development artifact and original source files. Each step reveals only completed H1 candles and observations available by that UTC close.</p>
      {state === "unavailable" ? <p role="status" className="mt-4 border border-line bg-raised p-4 text-sm text-fg-2">Verified development replay unavailable. The approved local artifact or a source check could not be satisfied.</p> : (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setPlaying(true)} disabled={state !== "ready" || playing || !current || step >= current.total - 1} className="rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg disabled:opacity-40">Play</button>
            <button type="button" onClick={() => setPlaying(false)} disabled={!playing} className="rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg disabled:opacity-40">Pause</button>
            <button type="button" onClick={advance} disabled={state !== "ready" || playing || !current || step >= current.total - 1} className="rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg disabled:opacity-40">Step</button>
            <button type="button" onClick={reset} disabled={state !== "ready" || step === 0} className="rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg disabled:opacity-40">Reset</button>
            <p className="ml-auto text-xs text-fg-2">UTC close: <time className="num text-fg" dateTime={current?.clock}>{current ? date(current.clock) : "Loading…"}</time></p>
          </div>
          {current && <>
            <p className="mt-2 text-xs text-fg-3">Step {current.step + 1} of {current.total} · last 80 completed bid H1 candles · display coordinates only; no raw dataset download</p>
            <div className="mt-3 overflow-x-auto border border-line bg-raised p-2">
              <svg viewBox="0 0 640 124" role="img" aria-label={`Completed historical XAUUSD H1 candles through ${date(current.clock)}`} className="h-48 min-w-[640px] w-full">
                {current.bars.map((bar, i) => <g key={i} fill={bar.rising ? "#2be38a" : "#ff4f64"} stroke={bar.rising ? "#2be38a" : "#ff4f64"}>
                  <line x1={bar.x} x2={bar.x} y1={bar.top} y2={bar.bottom} />
                  <rect x={bar.x - 2} y={bar.bodyTop} width="4" height={Math.max(1, bar.bodyBottom - bar.bodyTop)} />
                </g>)}
              </svg>
            </div>
            <p className="mt-2 text-xs text-fg-3">Source: MetaQuotes demo bid H1 feed, extracted in 2026. Historical quote vintage is unverified. Chart omits the price scale and raw OHLC values.</p>
            <div className="mt-5 grid gap-3 lg:grid-cols-2">
              {groups.map((group) => <section key={group} className="border border-line bg-raised p-4">
                <h3 className="text-sm font-semibold text-fg">{groupTitle[group]}</h3>
                <ul className="mt-3 divide-y divide-line">{(current.categories[group] ?? []).map((row) => <li key={row.name} className="py-3 text-xs">
                  <p className="font-semibold text-fg">{names[row.name] ?? row.name}</p>
                  <p className="num mt-1 text-sm text-fg-2">{row.status === "missing" ? "Missing" : format(row.value)}</p>
                  {row.status === "missing" ? <p className="mt-1 text-fg-3">{row.reason ?? "Source recorded a missing value."}</p> : null}
                  {row.observedAt && row.availableAt ? <p className="mt-1 text-fg-3">Observed: {date(row.observedAt)} · Replay available: {date(row.availableAt)}</p> : null}
                  {row.source ? <p className="mt-1 text-fg-3">Source: {sourceUrl(row) ? <a href={sourceUrl(row)!} className="text-info underline-offset-2 hover:underline">{row.source}</a> : row.source}</p> : null}
                  {row.limitations?.length ? <p className="mt-1 text-fg-3">{row.limitations.join(" · ")}</p> : null}
                </li>)}</ul>
              </section>)}
            </div>
          </>}
        </>
      )}
    </Panel>
    <HistoricalJournal clock={current?.clock ?? null} playing={playing} />
    </>
  );
}

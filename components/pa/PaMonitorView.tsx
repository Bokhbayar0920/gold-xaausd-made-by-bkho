"use client";

/**
 * R003 price-action monitor, live view (owner only). Shows what the monitor sees: the 0.1 s quote and spread, the 8
 * timeframes (direction, sideways), why there is or is no signal, the setup card with its FIXED Entry / SL / TP, the
 * chart, and the Forward Ledger. UNTESTED: no edge is claimed and nothing here can place an order.
 */
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import { createSseParser, type FeedTick } from "@/lib/signal/v2/pa/feed";
import type { LedgerEntry } from "@/lib/signal/v2/pa/ledger";
import type { PaState } from "@/lib/signal/v2/pa/types";
import type { Candle } from "@/lib/types";
import { explainSetup, type ExplainInput } from "@/lib/signal/v2/pa/explain";
import { PA_COLORS, PaChart, type PaOverlay } from "./PaChart";

interface LedgerView {
  available: boolean;
  entries: LedgerEntry[];
  stats: { published: number; open: number; tp: number; sl: number; expired: number; netR: number; avgR: number | null } | null;
}
type Conn = "connecting" | "open" | "signin" | "forbidden" | "notconfigured" | "error";

const TEXT = {
  en: {
    title: "R003 price-action monitor",
    banner: "UNTESTED. No edge is claimed and no backtest was run (by the owner's choice). Monitor only: it cannot place an order. The only evidence it can ever produce is the Forward Ledger below.",
    quote: "Live quote (0.1 s refresh)",
    bid: "Bid",
    ask: "Ask",
    spread: "Spread",
    feedUp: "MT5 feed live",
    feedDown: "MT5 feed down",
    tfs: "8 timeframes",
    tf: "TF",
    trend: "Direction",
    atr: "ATR",
    side: "Sideways / disagreement: no signal",
    aligned: "Big timeframes agree",
    gates: "Why a signal is or is not there",
    progress: "M15 / M30 sweep → BOS → M5 zone → M1 retest",
    setup: "Setup (fixed levels)",
    none: "No high-probability setup right now. Skipping is the rule.",
    entry: "Entry",
    sl: "Fixed SL",
    tp: "Fixed TP",
    rr: "R:R",
    where: "Location",
    ledger: "Forward Ledger",
    ledgerNone: "The ledger file is not on this machine (the monitor process writes it: pa_monitor/run.mts). Nothing to show here.",
    ledgerEmpty: "No signal has been published yet.",
    when: "Published (UTC)",
    status: "Result",
    r: "R",
    published: "published",
    signin: "Sign in with the owner account to open the monitor.",
    forbidden: "Only the owner account can open the monitor.",
    notconfigured: "The MT5 bridge isn't set up on this server (MT5_BRIDGE_URL, MT5_BRIDGE_SECRET).",
    connecting: "Connecting…",
    reconnecting: "Connection to the server lost, reconnecting…",
    updated: "updated",
    basis: "What this trade is based on",
    noBasis: "This ledger row was written before the structure was kept: only its levels are drawn.",
    pick: "Click a ledger row to draw that trade on the chart.",
    shown: "On the chart",
    legend: "Chart legend",
    lg: [["keyZone", "Key zone (H1/H4/D1 swing)"], ["swept", "Swept swing and sweep wick"], ["bos", "BOS level"], ["zone", "M5 FVG / order-block zone"], ["entry", "Entry"], ["bull", "TP (reward band)"], ["bear", "SL (risk band)"]],
  },
  mn: {
    title: "R003 price-action монитор",
    banner: "ШАЛГАГДААГҮЙ (UNTESTED). Edge нотлогдоогүй, backtest хийгээгүй (эзмийн шийдвэр). Зөвхөн хяналт: захиалга илгээж чадахгүй. Нотолгоо нь зөвхөн доорх Forward Ledger-ээс гарна.",
    quote: "Шууд үнэ (0.1 сек шинэчлэл)",
    bid: "Bid",
    ask: "Ask",
    spread: "Spread",
    feedUp: "MT5 урсгал ажиллаж байна",
    feedDown: "MT5 урсгал тасарсан",
    tfs: "8 timeframe",
    tf: "TF",
    trend: "Чиглэл",
    atr: "ATR",
    side: "Sideways / зөрөлдөөн: дохио байхгүй",
    aligned: "Том timeframe-үүд нэг чиглэлтэй",
    gates: "Дохио яагаад байгаа / байхгүй вэ",
    progress: "M15 / M30 sweep → BOS → M5 бүс → M1 retest",
    setup: "Setup (тогтмол түвшин)",
    none: "Одоогоор өндөр магадлалтай setup алга. Алгасах нь дүрэм.",
    entry: "Entry",
    sl: "Тогтмол SL",
    tp: "Тогтмол TP",
    rr: "R:R",
    where: "Байршил",
    ledger: "Forward Ledger",
    ledgerNone: "Ledger файл энэ машин дээр алга (түүнийг монитор процесс pa_monitor/run.mts бичдэг). Харуулах зүйл алга.",
    ledgerEmpty: "Одоогоор нэг ч дохио гараагүй.",
    when: "Гарсан (UTC)",
    status: "Үр дүн",
    r: "R",
    published: "гарсан",
    signin: "Мониторыг нээхийн тулд эзмийн бүртгэлээр нэвтэрнэ үү.",
    forbidden: "Мониторыг зөвхөн эзмийн бүртгэл нээнэ.",
    notconfigured: "Энэ сервер дээр MT5 bridge тохируулагдаагүй (MT5_BRIDGE_URL, MT5_BRIDGE_SECRET).",
    connecting: "Холбогдож байна…",
    reconnecting: "Серверийн холболт тасарлаа, дахин холбогдож байна…",
    updated: "шинэчлэгдсэн",
    basis: "Энэ арилжаа юун дээр тулгуурласан бэ",
    noBasis: "Энэ мөр бүтцийг хадгалахаас өмнө бичигдсэн тул зөвхөн түвшингүүд зурагдана.",
    pick: "Ledger-ийн мөр дээр дарж тэр арилжааг график дээр харна.",
    shown: "Графикт харагдаж буй",
    legend: "Графикийн тайлбар",
    lg: [["keyZone", "Түлхүүр бүс (H1/H4/D1 swing)"], ["swept", "Цоолсон swing ба sweep-ийн хошуу"], ["bos", "BOS түвшин"], ["zone", "M5 FVG / order-block бүс"], ["entry", "Entry"], ["bull", "TP (ашгийн хэсэг)"], ["bear", "SL (эрсдэлийн хэсэг)"]],
  },
} as const;

const tone = (t: string) => (t === "UP" ? "text-bull" : t === "DOWN" ? "text-bear" : "text-fg-3");
const p2 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(2));
const utc = (sec: number) => new Date(sec * 1000).toISOString().replace("T", " ").slice(0, 16);

export function PaMonitorView() {
  const { getAccessToken } = useAuth();
  const { lang } = useI18n();
  const l = TEXT[lang === "mn" ? "mn" : "en"];
  const [conn, setConn] = useState<Conn>("connecting");
  const [link, setLink] = useState<{ live: boolean; downReason: string | null }>({ live: false, downReason: null });
  const [tick, setTick] = useState<FeedTick | null>(null);
  const [state, setState] = useState<PaState | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [ledger, setLedger] = useState<LedgerView | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      while (!stop.signal.aborted) {
        try {
          const token = await getAccessToken();
          if (!token) {
            setConn("signin");
            await new Promise((r) => setTimeout(r, 3000));
            continue;
          }
          const res = await fetch("/api/pa/stream", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: stop.signal });
          if (res.status === 401) setConn("signin");
          else if (res.status === 403) {
            setConn("forbidden");
            return;
          } else if (res.status === 503) setConn("notconfigured");
          else if (!res.ok || !res.body) setConn("error");
          else {
            setConn("open");
            const parse = createSseParser((event, data) => {
              const d = JSON.parse(data);
              if (event === "tick") setTick(d);
              else if (event === "state") setState(d);
              else if (event === "link") setLink(d);
              else if (event === "chart") setCandles(d.candles);
              else if (event === "ledger") setLedger(d);
            });
            const reader = res.body.getReader();
            const dec = new TextDecoder();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              parse(dec.decode(value, { stream: true }));
            }
            setConn("connecting");
          }
        } catch {
          if (stop.signal.aborted) return;
          setConn("error");
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    })();
    return () => stop.abort();
  }, [getAccessToken]);

  const [pick, setPick] = useState<string | null>(null);
  const sig = state?.signal ?? null;
  const rows = ledger?.entries ?? [];
  // What is drawn: the clicked ledger row, else the live signal, else the newest still-open trade, else the newest row.
  const shown = useMemo(() => {
    const clicked = pick ? rows.find((e) => e.id === pick) : undefined;
    const e = clicked ?? (sig ? rows.find((r) => r.id === sig.id) : undefined) ?? [...rows].reverse().find((r) => r.status === "OPEN") ?? rows[rows.length - 1];
    if (clicked || !sig) return e ? { id: e.id, side: e.side, entry: e.entry, stopLoss: e.stopLoss, takeProfit: e.takeProfit, rr: e.rewardToRisk, at: e.publishedAtSec, basis: e.basis ?? null, status: e.status as string } : null;
    return { id: sig.id, side: sig.side, entry: sig.entry, stopLoss: sig.stopLoss, takeProfit: sig.takeProfit, rr: sig.rewardToRisk, at: Math.floor(Date.parse(sig.triggeredAt) / 1000), basis: { keyZone: sig.keyZone, sweep: sig.sweep, bos: sig.bos, zone: sig.zone, trigger: sig.trigger }, status: "LIVE" };
  }, [pick, rows, sig]);
  const overlay: PaOverlay | null = useMemo(
    () => (shown ? { side: shown.side, entry: shown.entry, stopLoss: shown.stopLoss, takeProfit: shown.takeProfit, basis: shown.basis, fromSec: shown.at } : null),
    [shown],
  );
  const why = useMemo(() => {
    if (!shown?.basis) return null;
    const sweepTf = (shown.id.split(":")[1] === "M30" ? "M30" : "M15") as "M15" | "M30";
    const x: ExplainInput = { ...shown.basis, side: shown.side, sweepTf, entry: shown.entry, stopLoss: shown.stopLoss, takeProfit: shown.takeProfit, rewardToRisk: shown.rr };
    return explainSetup(x, lang === "mn" ? "mn" : "en");
  }, [shown, lang]);

  const blocked = conn === "signin" ? l.signin : conn === "forbidden" ? l.forbidden : conn === "notconfigured" ? l.notconfigured : null;
  const card = "bg-panel p-4 sm:p-5";
  const h2 = "text-sm font-semibold text-fg";

  return (
    <div className="space-y-px">
      <p role="note" className="border-l-2 border-risk bg-panel px-4 py-3 text-xs leading-relaxed text-fg-2">{l.banner}</p>
      {blocked ? (
        <p className={cn(card, "text-sm text-fg-2")}>{blocked}</p>
      ) : (
        <>
          <section className={card} aria-labelledby="pa-quote">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="pa-quote" className={h2}>{l.quote}</h2>
              <span className={cn("text-xs font-medium", link.live ? "text-bull" : "text-bear")}>{conn !== "open" ? (conn === "connecting" ? l.connecting : l.reconnecting) : link.live ? l.feedUp : `${l.feedDown}${link.downReason ? `: ${link.downReason}` : ""}`}</span>
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-4 text-center">
              {[[l.bid, p2(tick?.bid)], [l.ask, p2(tick?.ask)], [l.spread, p2(tick?.spread)]].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-2xs uppercase tracking-widest text-fg-3">{k}</dt>
                  <dd className="num mt-1 text-2xl font-medium text-fg">{v}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={card} aria-labelledby="pa-tfs">
            <h2 id="pa-tfs" className={h2}>{l.tfs}</h2>
            <p className={cn("mt-1 text-xs", state?.direction ? tone(state.direction === "BUY" ? "UP" : "DOWN") : "text-fg-3")}>
              {state ? (state.direction ? `${l.aligned}: ${state.direction}` : l.side) : l.connecting}
            </p>
            <table className="mt-3 w-full text-left text-sm">
              <thead><tr className="text-2xs uppercase tracking-widest text-fg-3"><th className="py-1 pr-3 font-medium">{l.tf}</th><th className="py-1 pr-3 font-medium">{l.trend}</th><th className="py-1 pr-3 text-right font-medium">{l.atr}</th><th className="py-1 text-right font-medium">Close</th></tr></thead>
              <tbody>
                {(state?.tf ?? []).slice().reverse().map((t) => (
                  <tr key={t.tf} className="border-t border-line">
                    <th scope="row" className="py-1.5 pr-3 font-medium text-fg">{t.tf}</th>
                    <td className={cn("py-1.5 pr-3 font-medium", tone(t.trend))}>{t.trend === "RANGE" ? "RANGE / sideways" : t.trend}</td>
                    <td className="num py-1.5 pr-3 text-right text-fg-2">{p2(t.atr)}</td>
                    <td className="num py-1.5 text-right text-fg-2">{p2(t.lastClose)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className={card} aria-labelledby="pa-setup">
            <h2 id="pa-setup" className={h2}>{l.setup}</h2>
            {shown ? (
              <div className="mt-3 space-y-3">
                <p className={cn("text-lg font-semibold", shown.side === "BUY" ? "text-bull" : "text-bear")}>XAUUSD {shown.side} <span className="text-xs font-normal text-fg-3">· {l.shown}: {shown.status}</span></p>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[[l.entry, shown.entry], [l.sl, shown.stopLoss], [l.tp, shown.takeProfit]].map(([k, v]) => (
                    <div key={String(k)}><dt className="text-2xs uppercase tracking-widest text-fg-3">{k}</dt><dd className="num mt-1 text-xl font-medium text-fg">{p2(v as number | null)}</dd></div>
                  ))}
                  <div><dt className="text-2xs uppercase tracking-widest text-fg-3">{l.rr}</dt><dd className="num mt-1 text-xl font-medium text-fg">1 : {p2(shown.rr)}</dd></div>
                </dl>
                <h3 className="text-xs font-semibold text-fg">{l.basis}</h3>
                {why ? (
                  <ol className="space-y-1 text-xs leading-relaxed text-fg-2">{why.map((r) => <li key={r}>{r}</li>)}</ol>
                ) : (
                  <p className="text-xs text-fg-3">{l.noBasis}</p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-sm text-fg-2">{l.none}</p>
            )}
            <PaChart candles={candles} overlay={overlay} className="mt-4 h-96 w-full" />
            <div className="mt-2">
              <p className="sr-only">{l.legend}</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-fg-2">
                {l.lg.map(([k, t]) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-2 w-3 rounded-sm" style={{ background: PA_COLORS[k as keyof typeof PA_COLORS] }} />{t}</li>)}
              </ul>
            </div>
          </section>

          <section className={card} aria-labelledby="pa-why">
            <h2 id="pa-why" className={h2}>{l.gates}</h2>
            <ul className="mt-3 space-y-1 text-xs text-fg-2">
              {(state?.gates ?? []).map((g) => (
                <li key={g.id} className="flex gap-2"><span aria-hidden className={g.ok === true ? "text-bull" : g.ok === false ? "text-bear" : "text-fg-3"}>{g.ok === true ? "✓" : g.ok === false ? "✗" : "·"}</span><span>{g.text}</span></li>
              ))}
            </ul>
            <h3 className="mt-4 text-xs font-semibold text-fg">{l.progress}</h3>
            <ul className="mt-2 space-y-1 text-xs text-fg-2">{(state?.progress ?? []).map((p) => <li key={p.tf}>{p.text}</li>)}</ul>
          </section>

          <section className={card} aria-labelledby="pa-ledger">
            <h2 id="pa-ledger" className={h2}>{l.ledger}</h2>
            {!ledger || !ledger.available ? (
              <p className="mt-2 text-sm text-fg-2">{l.ledgerNone}</p>
            ) : ledger.entries.length === 0 ? (
              <p className="mt-2 text-sm text-fg-2">{l.ledgerEmpty}</p>
            ) : (
              <>
                <p className="mt-1 text-2xs text-fg-3">{l.pick}</p>
                {ledger.stats && <p className="num mt-2 text-xs text-fg-2">{ledger.stats.published} {l.published} · TP {ledger.stats.tp} · SL {ledger.stats.sl} · expired {ledger.stats.expired} · open {ledger.stats.open} · net {ledger.stats.netR} R</p>}
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[34rem] text-left text-xs">
                    <thead><tr className="text-2xs uppercase tracking-widest text-fg-3"><th className="py-1 pr-3 font-medium">{l.when}</th><th className="py-1 pr-3 font-medium">Side</th><th className="py-1 pr-3 text-right font-medium">{l.entry}</th><th className="py-1 pr-3 text-right font-medium">SL</th><th className="py-1 pr-3 text-right font-medium">TP</th><th className="py-1 pr-3 text-right font-medium">{l.rr}</th><th className="py-1 font-medium">{l.status}</th></tr></thead>
                    <tbody>
                      {ledger.entries.map((e) => (
                        <tr key={e.id} onClick={() => setPick(e.id)} aria-selected={shown?.id === e.id} className={cn("cursor-pointer border-t border-line text-fg-2 hover:bg-raised", shown?.id === e.id && "bg-raised")}>
                          <td className="num py-1.5 pr-3"><button type="button" onClick={() => setPick(e.id)} className="underline-offset-2 hover:underline">{utc(e.publishedAtSec)}</button></td>
                          <td className={cn("py-1.5 pr-3 font-medium", e.side === "BUY" ? "text-bull" : "text-bear")}>{e.side}</td>
                          <td className="num py-1.5 pr-3 text-right">{p2(e.entry)}</td>
                          <td className="num py-1.5 pr-3 text-right">{p2(e.stopLoss)}</td>
                          <td className="num py-1.5 pr-3 text-right">{p2(e.takeProfit)}</td>
                          <td className="num py-1.5 pr-3 text-right">1:{p2(e.rewardToRisk)}</td>
                          <td className="py-1.5">{e.status}{e.rMultiple !== undefined ? ` (${e.rMultiple > 0 ? "+" : ""}${e.rMultiple} ${l.r})` : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

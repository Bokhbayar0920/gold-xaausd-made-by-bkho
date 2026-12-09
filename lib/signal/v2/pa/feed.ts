/**
 * The R003 monitor's data feed: a client of the MT5 bridge's /api/stream (tick every 100 ms plus the last two
 * bars of each timeframe whenever they change) and /api/candles (history, loaded at start and after every
 * reconnect). Isomorphic and framework-free so both the standalone monitor (pa_monitor/run.mts) and the Next.js
 * server can use it. Data only: it never sends anything but GETs. The bridge token is passed in, never logged.
 *
 * Reconnects with backoff 1, 2, 5, 10, 30 s. A stream silent for 3 s is treated as dead (the bridge repeats an
 * unchanged tick every second, so silence means the link, not a quiet market).
 */
import type { Candle } from "../../../types";
import { PA_HISTORY, PA_TFS, type PaTf } from "./params";
import type { PaBars } from "./types";

export const BACKOFF_SECONDS = [1, 2, 5, 10, 30] as const;
export const STALE_MS = 3_000;

export interface FeedTick {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  /** UTC ISO of the broker tick, or null while the broker offset is being learned. */
  time: string | null;
  quietSeconds: number;
}

export type FeedEvent = "tick" | "bars" | "up" | "down";

export interface FeedOptions {
  baseUrl: string;
  token: string;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
  /** Sleep that resolves early when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  staleMs?: number;
  backoff?: readonly number[];
  onEvent?: (event: FeedEvent, detail?: string) => void;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Checked bars, oldest first: finite prices, high >= open/close >= low, strictly increasing times. */
export function cleanBars(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Candle[] = [];
  for (const b of raw as Record<string, unknown>[]) {
    const { time, open, high, low, close } = b ?? {};
    if (![time, open, high, low, close].every(num)) continue;
    const [t, o, h, l, c] = [time, open, high, low, close] as number[];
    if (!(l > 0 && h >= Math.max(o, c) && l <= Math.min(o, c))) continue;
    if (out.length && t <= out[out.length - 1].time) continue;
    out.push({ time: t, open: o, high: h, low: l, close: c });
  }
  return out;
}

/** Server-Sent Events parser: feed it text chunks, get complete { event, data } messages. */
export function createSseParser(onMessage: (event: string, data: string) => void) {
  let buf = "";
  return (chunk: string) => {
    buf += chunk.replace(/\r\n/g, "\n");
    for (let i = buf.indexOf("\n\n"); i !== -1; i = buf.indexOf("\n\n")) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith(":")) continue;
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length) onMessage(event, data.join("\n"));
    }
  };
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

export class PaFeed {
  bars: PaBars = Object.fromEntries(PA_TFS.map((tf) => [tf, [] as Candle[]])) as unknown as PaBars;
  tick: FeedTick | null = null;
  live = false;
  /** Why the feed is down (null while live). */
  downReason: string | null = "starting";
  lastEventMs = 0;
  /** Counts bars events: lets a consumer notice that something changed. */
  version = 0;

  private announcedDown = false;
  private o: Required<Omit<FeedOptions, "onEvent">> & Pick<FeedOptions, "onEvent">;

  constructor(opts: FeedOptions) {
    this.o = {
      fetchFn: fetch,
      nowMs: Date.now,
      sleep: defaultSleep,
      staleMs: STALE_MS,
      backoff: BACKOFF_SECONDS,
      ...opts,
      baseUrl: opts.baseUrl.replace(/\/+$/, ""),
    };
  }

  private headers = (): Record<string, string> => ({ Authorization: `Bearer ${this.o.token}`, Accept: "application/json", "ngrok-skip-browser-warning": "1" });

  /** Loads the history of all eight timeframes; throws on any failure (the caller retries with backoff). */
  async loadHistory(signal: AbortSignal): Promise<void> {
    const loaded = await Promise.all(
      PA_TFS.map(async (tf) => {
        const res = await this.o.fetchFn(`${this.o.baseUrl}/api/candles?tf=${tf}&count=${PA_HISTORY[tf]}`, { headers: this.headers(), cache: "no-store", signal });
        const body = (await res.json().catch(() => null)) as { candles?: unknown; detail?: { message?: string } } | null;
        if (!res.ok || !body) throw new Error(`history ${tf}: ${body?.detail?.message ?? `HTTP ${res.status}`}`);
        const bars = cleanBars(body.candles);
        if (bars.length === 0) throw new Error(`history ${tf}: no usable bars`);
        return [tf, bars] as const;
      }),
    );
    for (const [tf, bars] of loaded) this.bars[tf] = bars;
    this.version++;
  }

  /** Merges the bridge's last-two-bars update: replaces the bar with the same open time, appends a newer one. */
  applyBars(tf: PaTf, incoming: Candle[]): void {
    const list = this.bars[tf];
    for (const c of incoming) {
      let k = list.length - 1;
      while (k >= 0 && list[k].time > c.time) k--;
      if (k >= 0 && list[k].time === c.time) list[k] = c;
      else if (k === list.length - 1) list.push(c);
      else list.splice(k + 1, 0, c);
    }
    const cap = PA_HISTORY[tf] + 50;
    if (list.length > cap) list.splice(0, list.length - cap);
    this.version++;
  }

  private handle(event: string, raw: string): void {
    this.lastEventMs = this.o.nowMs();
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event === "tick") {
      if (!num(d.bid) || !num(d.ask) || !(d.bid > 0) || !(d.ask >= d.bid)) return;
      this.tick = { symbol: typeof d.symbol === "string" ? d.symbol : "", bid: d.bid, ask: d.ask, spread: Math.round((d.ask - d.bid) * 100) / 100, time: typeof d.time === "string" ? d.time : null, quietSeconds: num(d.quiet_seconds) ? d.quiet_seconds : 0 };
      this.setLive(true);
      this.o.onEvent?.("tick");
    } else if (event === "bars") {
      const tf = d.tf as PaTf;
      if (!PA_TFS.includes(tf)) return;
      this.applyBars(tf, cleanBars(d.candles));
      this.setLive(true);
      this.o.onEvent?.("bars", tf);
    } else if (event === "down") {
      this.setLive(false, typeof d.message === "string" ? d.message : "bridge reports MT5 down");
    }
  }

  private setLive(live: boolean, reason: string | null = null): void {
    // "down" is announced once per outage, also when the feed was never up (the very first connection failed).
    const announce = live ? !this.live : !this.announcedDown;
    this.live = live;
    this.downReason = live ? null : (reason ?? "no data");
    this.announcedDown = !live;
    if (announce) this.o.onEvent?.(live ? "up" : "down", this.downReason ?? undefined);
  }

  /** One connection: history, then the stream until it ends, errors or goes silent. Resolves when it ended. */
  async runOnce(signal: AbortSignal): Promise<{ events: number }> {
    await this.loadHistory(signal);
    const ctl = new AbortController();
    const abort = () => ctl.abort();
    signal.addEventListener("abort", abort, { once: true });
    this.lastEventMs = this.o.nowMs();
    const watchdog = setInterval(() => {
      if (this.o.nowMs() - this.lastEventMs > this.o.staleMs) ctl.abort();
    }, Math.max(50, Math.min(500, this.o.staleMs / 3)));
    let events = 0;
    try {
      const res = await this.o.fetchFn(`${this.o.baseUrl}/api/stream`, { headers: { ...this.headers(), Accept: "text/event-stream" }, cache: "no-store", signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error(`stream: HTTP ${res.status}`);
      const parse = createSseParser((e, data) => {
        events++;
        this.handle(e, data);
      });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parse(dec.decode(value, { stream: true }));
      }
    } finally {
      clearInterval(watchdog);
      signal.removeEventListener("abort", abort);
    }
    return { events };
  }

  /** Reconnects forever (until aborted): backoff 1, 2, 5, 10, 30 s; resets once a connection delivered data. */
  async run(signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      let reason = "stream ended";
      let delivered = false;
      try {
        delivered = (await this.runOnce(signal)).events > 0;
      } catch (err) {
        reason = signal.aborted ? "stopped" : err instanceof Error ? err.message : "error";
      }
      if (signal.aborted) break;
      this.setLive(false, `${reason} (retrying)`);
      failures = delivered ? 0 : failures + 1;
      const wait = this.o.backoff[Math.max(1, Math.min(failures, this.o.backoff.length)) - 1];
      await this.o.sleep(wait * 1000, signal);
    }
  }
}

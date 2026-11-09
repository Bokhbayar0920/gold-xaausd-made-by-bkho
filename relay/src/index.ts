/**
 * Gold Desk price relay (Cloudflare Worker + one Durable Object).
 *
 * Finnhub's free plan allows a single WebSocket per API key. When every
 * browser connected to Finnhub directly, a second device knocked the first
 * offline. Here one Durable Object ("PriceHub") holds that single
 * connection and broadcasts trades to every visitor, and the key never
 * reaches a browser.
 *
 *   Browser ── wss://…/stream ──▶ Worker ──▶ PriceHub (one instance) ──▶ Finnhub
 *
 * Protocol (relay → browser, JSON text frames):
 *   { type: "snapshot", trades: [[t, p], …] }  on connect: up to 30 min of prices, at most one per second
 *   { type: "trades",   trades: [[t, p], …] }  new trades, batched every 250 ms (t = UNIX ms, p = price)
 *   { type: "status",   upstream, message? }   Finnhub link: "connecting" | "connected" | "down" | "error"
 *   { type: "hb",       at }                   heartbeat every 30 s, so browsers can spot a dead socket
 *
 * Cost: the Finnhub connection is opened only while someone is watching (or
 * the background alert job needs prices) and closed about a minute after the
 * last visitor leaves. Visitor sockets use the Hibernation API.
 *
 * Background alerts: a cron trigger (wrangler.jsonc, every 2 minutes) asks
 * the hub for recent prices, which keeps the Finnhub link open while the job
 * runs, and posts them to the dashboard's /api/cron/setup-alerts (APP_URL,
 * with the CRON_SECRET secret). That endpoint runs the setup engine and sends
 * Telegram and Web Push alerts with the dashboard closed.
 */
import { DurableObject } from "cloudflare:workers";

type RelayEnv = Env & {
  /** Secret: `wrangler secret put FINNHUB_API_KEY`. */
  FINNHUB_API_KEY?: string;
  /** The dashboard's address for the alert job, e.g. https://gold-desk.vercel.app (a var). */
  APP_URL?: string;
  /** Secret shared with the dashboard's CRON_SECRET: `wrangler secret put CRON_SECRET`. */
  CRON_SECRET?: string;
  /** Local testing only: a fake Finnhub server. */
  FINNHUB_WS_URL?: string;
};

type Trade = [t: number, p: number];
type UpstreamState = "idle" | "connecting" | "connected" | "down" | "error";

const HISTORY_MS = 30 * 60_000;
const BROADCAST_MS = 250;
/** Alarm cadence: heartbeat, upstream health check, idle shutdown. */
const TICK_MS = 30_000;
/** Keep Finnhub open this long after the last visitor leaves (a reload shouldn't reconnect it). */
const IDLE_CLOSE_MS = 60_000;
/** Finnhub sends pings. This long without any message means the socket is dead. */
const UPSTREAM_SILENCE_MS = 90_000;
/** The upstream backoff resets only after a connection lasts this long. */
const STABLE_MS = 30_000;
const MAX_CLIENTS = 500;
/** How often to persist the last trade, so a restarted relay can still greet visitors. */
const SAVE_EVERY_MS = 60_000;
/**
 * The alert job keeps Finnhub open this long after each run. Longer than the cron's 2-minute
 * period, so the link stays up between runs instead of reconnecting every time.
 */
const CRON_KEEP_MS = 150_000;
/** How long a cron run waits for a fresh price when the link was just opened. */
const CRON_WAIT_MS = 10_000;

/** Jittered exponential backoff: 0.5–1 s, 1–2 s … capped at 30–60 s. Gentle on Finnhub. */
const backoff = (attempt: number) => {
  const cap = Math.min(60_000, 1_000 * 2 ** attempt);
  return Math.round(cap / 2 + Math.random() * (cap / 2));
};

export class PriceHub extends DurableObject<RelayEnv> {
  private upstream: WebSocket | null = null;
  private state: UpstreamState = "idle";
  private message: string | undefined;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private lastUpstreamAt = 0;
  /** Trades from the last 30 minutes, oldest first. */
  private history: Trade[] = [];
  private pending: Trade[] = [];
  private idleSince: number | null = null;
  private savedAt = 0;
  private savedT = 0;
  /** The alert job wants Finnhub open until this time (UNIX ms). */
  private cronUntil = 0;

  constructor(ctx: DurableObjectState, env: RelayEnv) {
    super(ctx, env);
    // Runs again after an eviction or restart: in-memory state is rebuilt from here and
    // from the next alarm. Only the last trade is persisted.
    ctx.blockConcurrencyWhile(async () => {
      const last = await ctx.storage.get<Trade>("last");
      if (last) {
        this.history = [last];
        this.savedT = last[0];
      }
    });
  }

  /** A visitor's WebSocket upgrade, forwarded by the Worker. */
  async fetch(): Promise<Response> {
    if (this.ctx.getWebSockets().length >= MAX_CLIENTS) {
      return new Response("Too many connections", { status: 503 });
    }
    // Start Finnhub first, so its "connecting" broadcast goes out before this visitor joins;
    // the visitor then gets the current status once, right after the snapshot.
    this.idleSince = null;
    this.ensureUpstream();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ type: "snapshot", trades: this.snapshot() }));
    server.send(this.statusFrame());
    await this.ensureAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * For the scheduled alert job: recent prices (one per second, last 30 minutes). Keeps
   * Finnhub open for the next CRON_KEEP_MS and, if no price arrived in the last minute,
   * waits up to CRON_WAIT_MS for one (the link may have just been opened).
   */
  async samples(): Promise<{ trades: Trade[]; upstream: UpstreamState }> {
    this.cronUntil = Date.now() + CRON_KEEP_MS;
    this.ensureUpstream();
    await this.ensureAlarm();
    const deadline = Date.now() + CRON_WAIT_MS;
    while (Date.now() < deadline && !((this.history.at(-1)?.[0] ?? 0) > Date.now() - 60_000)) {
      await new Promise((r) => setTimeout(r, 250));
    }
    return { trades: this.snapshot(), upstream: this.state };
  }

  /** Read-only numbers for GET /health. */
  async stats() {
    const last = this.history.at(-1);
    return {
      upstream: this.state,
      message: this.message ?? null,
      clients: this.ctx.getWebSockets().length,
      lastTradeAt: last ? new Date(last[0]).toISOString() : null,
      lastPrice: last ? last[1] : null,
      historySize: this.history.length,
    };
  }

  // Visitors only listen. Anything they send is ignored.
  async webSocketMessage(): Promise<void> {}

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.visitorLeft(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.visitorLeft(ws);
  }

  /**
   * Every 30 s while anyone is connected (or the idle minute is running):
   * heartbeat, Finnhub health check, idle shutdown, and saving the last trade.
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    const clients = this.ctx.getWebSockets().length;
    if (clients === 0 && now < this.cronUntil) {
      // Nobody watching, but the alert job needs prices: keep the link healthy.
      this.ensureUpstream();
      if (this.upstream && this.state === "connected" && now - this.lastUpstreamAt > UPSTREAM_SILENCE_MS) {
        this.restartUpstream();
      }
    } else if (clients === 0) {
      this.idleSince ??= now;
      if (now - this.idleSince >= IDLE_CLOSE_MS) {
        this.closeUpstream();
        await this.saveLast(true);
        return; // Nobody is watching: no further alarms until the next visitor.
      }
    } else {
      this.idleSince = null;
      this.ensureUpstream();
      if (this.upstream && this.state === "connected" && now - this.lastUpstreamAt > UPSTREAM_SILENCE_MS) {
        this.restartUpstream();
      }
      this.broadcast(JSON.stringify({ type: "hb", at: now }));
    }
    await this.saveLast();
    await this.ctx.storage.setAlarm(now + TICK_MS);
  }

  /* ── Visitors ─────────────────────────────────────────────────────────── */

  private async visitorLeft(ws: WebSocket) {
    const remaining = this.ctx.getWebSockets().filter((w) => w !== ws).length;
    if (remaining === 0) {
      this.idleSince = Date.now();
      await this.ensureAlarm();
    }
  }

  private broadcast(frame: string) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(frame);
      } catch {
        // Closing socket. Its close handler cleans up.
      }
    }
  }

  /** The last trade of each second in the last 30 minutes. Keeps the greeting small. */
  private snapshot(): Trade[] {
    const out: Trade[] = [];
    for (const trade of this.history) {
      const prev = out.at(-1);
      if (prev && Math.floor(prev[0] / 1000) === Math.floor(trade[0] / 1000)) out[out.length - 1] = trade;
      else out.push(trade);
    }
    return out;
  }

  private statusFrame() {
    return JSON.stringify({ type: "status", upstream: this.state === "idle" ? "connecting" : this.state, message: this.message });
  }

  private setState(state: UpstreamState, message?: string) {
    if (state === this.state && message === this.message) return;
    this.state = state;
    this.message = message;
    this.broadcast(this.statusFrame());
  }

  /* ── Finnhub ──────────────────────────────────────────────────────────── */

  private wantsUpstream() {
    if (this.ctx.getWebSockets().length > 0) return true;
    if (Date.now() < this.cronUntil) return true;
    return this.idleSince !== null && Date.now() - this.idleSince < IDLE_CLOSE_MS;
  }

  private ensureUpstream() {
    if (this.upstream || this.retryTimer) return;
    this.connectUpstream();
  }

  private connectUpstream() {
    const key = this.env.FINNHUB_API_KEY;
    if (!key) {
      this.setState("error", "The relay has no FINNHUB_API_KEY secret.");
      return;
    }
    this.setState(this.state === "error" ? "error" : "connecting", this.message);
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${this.env.FINNHUB_WS_URL || "wss://ws.finnhub.io"}?token=${encodeURIComponent(key)}`);
    } catch {
      this.upstreamFailed();
      return;
    }
    this.upstream = ws;

    ws.addEventListener("open", () => {
      if (this.upstream !== ws) return;
      ws.send(JSON.stringify({ type: "subscribe", symbol: this.env.SYMBOL }));
      this.lastUpstreamAt = Date.now();
      this.setState("connected");
      clearTimeout(this.stableTimer ?? null);
      this.stableTimer = setTimeout(() => (this.attempt = 0), STABLE_MS);
    });
    ws.addEventListener("message", (event) => {
      if (this.upstream !== ws) return;
      this.lastUpstreamAt = Date.now();
      this.onUpstreamMessage(event.data);
    });
    const lost = () => {
      if (this.upstream !== ws) return;
      this.upstream = null;
      clearTimeout(this.stableTimer ?? null);
      try {
        ws.close();
      } catch {
        // Already closed.
      }
      this.upstreamFailed();
    };
    ws.addEventListener("close", lost);
    ws.addEventListener("error", lost);
  }

  private upstreamFailed() {
    if (!this.wantsUpstream()) {
      this.setState("idle");
      return;
    }
    // A Finnhub error (e.g. a bad key) stays visible until a connection succeeds.
    if (this.state !== "error") this.setState("down");
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.wantsUpstream()) this.connectUpstream();
      else this.setState("idle");
    }, backoff(this.attempt++));
  }

  private restartUpstream() {
    const ws = this.upstream;
    this.upstream = null;
    clearTimeout(this.stableTimer ?? null);
    try {
      ws?.close();
    } catch {
      // Already closed.
    }
    this.upstreamFailed();
  }

  private closeUpstream() {
    clearTimeout(this.retryTimer ?? null);
    clearTimeout(this.stableTimer ?? null);
    clearTimeout(this.flushTimer ?? null);
    this.retryTimer = this.flushTimer = undefined;
    const ws = this.upstream;
    this.upstream = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "unsubscribe", symbol: this.env.SYMBOL }));
        ws.close();
      } catch {
        // Already closed.
      }
    }
    this.attempt = 0;
    this.setState("idle");
  }

  private onUpstreamMessage(data: string | ArrayBuffer) {
    let msg: { type?: string; data?: { s?: string; p?: number; t?: number }[]; msg?: string };
    try {
      msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
    } catch {
      return;
    }
    if (msg.type === "trade") {
      for (const trade of msg.data ?? []) {
        if (trade.s !== this.env.SYMBOL || !Number.isFinite(trade.p) || !Number.isFinite(trade.t)) continue;
        this.pending.push([trade.t as number, trade.p as number]);
      }
      if (this.pending.length > 0 && this.flushTimer === undefined) {
        this.flushTimer = setTimeout(() => this.flush(), BROADCAST_MS);
      }
    } else if (msg.type === "error") {
      this.setState("error", String(msg.msg ?? "Finnhub reported an error."));
    }
    // "ping": a keep-alive. Receiving it already refreshed lastUpstreamAt.
  }

  private flush() {
    this.flushTimer = undefined;
    if (this.pending.length === 0) return;
    const batch = this.pending.sort((a, b) => a[0] - b[0]);
    this.pending = [];
    const lastT = this.history.at(-1)?.[0] ?? 0;
    this.history.push(...batch);
    if (batch[0][0] < lastT) this.history.sort((a, b) => a[0] - b[0]);
    const cutoff = this.history[this.history.length - 1][0] - HISTORY_MS;
    let drop = 0;
    while (drop < this.history.length && this.history[drop][0] < cutoff) drop++;
    if (drop > 0) this.history.splice(0, drop);
    this.broadcast(JSON.stringify({ type: "trades", trades: batch }));
    // Trades flowing again means the link works, whatever error Finnhub reported earlier.
    if (this.state === "error" && this.upstream) this.setState("connected");
  }

  /* ── Storage ──────────────────────────────────────────────────────────── */

  private async ensureAlarm() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }

  private async saveLast(force = false) {
    const last = this.history.at(-1);
    if (!last || last[0] === this.savedT) return;
    if (!force && Date.now() - this.savedAt < SAVE_EVERY_MS) return;
    await this.ctx.storage.put("last", last);
    this.savedAt = Date.now();
    this.savedT = last[0];
  }
}

/** Origin allow-list from ALLOWED_ORIGINS. "*" in a pattern matches any characters. */
function originAllowed(origin: string | null, list: string): boolean {
  const patterns = list.split(",").map((p) => p.trim()).filter(Boolean);
  if (patterns.includes("*")) return true;
  if (!origin) return false; // Browsers always send Origin on WebSocket upgrades.
  return patterns.some((p) => {
    const re = new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);
    return re.test(origin);
  });
}

export default {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    const url = new URL(request.url);
    const hub = env.PRICE_HUB.getByName(env.SYMBOL) as DurableObjectStub<PriceHub>;

    if (url.pathname === "/health") {
      return Response.json(await hub.stats(), { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname !== "/stream") return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    if (!originAllowed(request.headers.get("Origin"), env.ALLOWED_ORIGINS)) {
      return new Response("Origin not allowed", { status: 403 });
    }
    return hub.fetch(request);
  },

  /**
   * Every 2 minutes (wrangler.jsonc "triggers"): hand recent spot prices to the dashboard's
   * alert job, which runs the setup engine and sends Telegram and Web Push alerts.
   */
  async scheduled(_controller, env): Promise<void> {
    if (!env.APP_URL || !env.CRON_SECRET) {
      console.warn("Alert job skipped: set the APP_URL var and the CRON_SECRET secret.");
      return;
    }
    const hub = env.PRICE_HUB.getByName(env.SYMBOL) as DurableObjectStub<PriceHub>;
    const { trades, upstream } = await hub.samples();
    let status = 0;
    let body = "";
    try {
      const res = await fetch(new URL("/api/cron/setup-alerts", env.APP_URL), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.CRON_SECRET}` },
        body: JSON.stringify({ trades }),
        signal: AbortSignal.timeout(55_000),
      });
      status = res.status;
      body = (await res.text()).slice(0, 600);
    } catch (err) {
      body = err instanceof Error ? err.message : String(err);
    }
    console.log(JSON.stringify({ event: "alert-job", status, upstream, prices: trades.length, response: body }));
  },
} satisfies ExportedHandler<RelayEnv>;

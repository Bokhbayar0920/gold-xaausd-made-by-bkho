/**
 * The website's own copy of the R003 feed + detector, for the live view (/pa). A DISPLAY copy: it publishes
 * nothing (no Telegram, no ledger writes); the monitor process (pa_monitor/run.mts) is the publisher, and its
 * ledger file is what the page shows as the Forward Ledger. Started on the first request and stopped after 60 s
 * without one. It needs a long-lived Node server: on serverless hosting an instance lives only as long as a
 * request, so the 100 ms refresh there is a best effort, not a latency guarantee. Server-only; data only.
 */
import "server-only";
import { PaFeed } from "../signal/v2/pa/feed";
import { Ledger } from "../signal/v2/pa/ledger";
import { PaMonitor } from "../signal/v2/pa/monitor";
import { PA } from "../signal/v2/pa/params";

const BRIDGE_URL = (process.env.MT5_BRIDGE_URL ?? "http://127.0.0.1:8000").trim().replace(/\/+$/, "");
const BRIDGE_TOKEN = (process.env.MT5_BRIDGE_SECRET || process.env.MT5_BRIDGE_TOKEN || process.env.BRIDGE_TOKEN || "").trim();
export const paFeedConfigured = BRIDGE_TOKEN.length >= 16 && (/^https:\/\/\S+$/.test(BRIDGE_URL) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(BRIDGE_URL));

const IDLE_MS = 60_000;

interface Handle {
  feed: PaFeed;
  monitor: PaMonitor;
  lastUse: number;
  stop: () => void;
}

const g = globalThis as unknown as { __paMonitor?: Handle };

/** The running display monitor, started if needed; null while the bridge isn't configured. */
export function getPaMonitor(): Handle | null {
  if (!paFeedConfigured) return null;
  if (g.__paMonitor) {
    g.__paMonitor.lastUse = Date.now();
    return g.__paMonitor;
  }
  const ctl = new AbortController();
  const feed = new PaFeed({ baseUrl: BRIDGE_URL, token: BRIDGE_TOKEN });
  const monitor = new PaMonitor(feed, new Ledger()); // throwaway ledger: nothing is published from here
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    monitor.step().catch(() => {}).finally(() => (busy = false));
    if (Date.now() - handle.lastUse > IDLE_MS) handle.stop();
  }, PA.REFRESH_MS);
  const handle: Handle = {
    feed,
    monitor,
    lastUse: Date.now(),
    stop: () => {
      clearInterval(timer);
      ctl.abort();
      if (g.__paMonitor === handle) delete g.__paMonitor;
    },
  };
  g.__paMonitor = handle;
  void feed.run(ctl.signal);
  return handle;
}

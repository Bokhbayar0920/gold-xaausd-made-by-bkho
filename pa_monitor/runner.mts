// R003 monitor process: MT5 bridge stream -> detector -> Forward Ledger -> Telegram. Monitor only, never orders.
// Start it with pa_monitor/README.md's command. Everything outside is injected so tests can run it with fakes.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PaFeed, type FeedOptions } from "../lib/signal/v2/pa/feed.ts";
import { Ledger } from "../lib/signal/v2/pa/ledger.ts";
import { errorMessage, recoveredMessage, signalMessage, type PaLang } from "../lib/signal/v2/pa/message.ts";
import { PaMonitor } from "../lib/signal/v2/pa/monitor.ts";
import { PA, PA_SYSTEM } from "../lib/signal/v2/pa/params.ts";
import type { TelegramSender } from "./telegram.mts";

export interface RunnerOptions {
  feed: Omit<FeedOptions, "onEvent">;
  ledgerPath: string;
  telegram: TelegramSender;
  lang?: PaLang;
  log?: (line: string) => void;
  nowMs?: () => number;
  /** Interval of the monitor pass in ms (100 by the frozen rules). */
  intervalMs?: number;
  signal: AbortSignal;
  /** Expected symbol (MT5_SYMBOL); a mismatch with the bridge's symbol is logged loudly. */
  symbol?: string;
}

/** Atomic write: a crash never leaves a half-written ledger. */
export function saveLedger(path: string, ledger: Ledger): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, ledger.toJson(), "utf8");
  renameSync(tmp, path);
}

export function loadLedger(path: string): Ledger {
  if (!existsSync(path)) return new Ledger();
  return Ledger.fromJson(readFileSync(path, "utf8")); // a corrupt file throws: better to stop than to forget what was sent
}

export async function runMonitor(o: RunnerOptions): Promise<{ monitor: PaMonitor; feed: PaFeed }> {
  const log = o.log ?? ((l: string) => console.log(`${new Date().toISOString()} ${l}`));
  const lang = o.lang ?? "mn";
  const ledger = loadLedger(o.ledgerPath);
  const tell = async (text: string, what: string) => {
    const r = await o.telegram.send(text);
    log(r.ok ? `telegram: ${what} sent` : `telegram: ${what} NOT sent (${r.reason})`);
  };
  const feed = new PaFeed({ ...o.feed, onEvent: (e, d) => { if (e === "down" || e === "up") log(`feed ${e}${d ? `: ${d}` : ""}`); } });
  let symbolChecked = false;
  const monitor = new PaMonitor(
    feed,
    ledger,
    {
      onSignal: async (entry, sig, state) => {
        log(`SIGNAL ${entry.id} ${sig.side} entry ${sig.entry} SL ${sig.stopLoss} TP ${sig.takeProfit} R:R ${sig.rewardToRisk}`);
        await tell(signalMessage(sig, state, lang), `signal ${entry.id}`);
      },
      onClosed: (closed) => closed.forEach((e) => log(`CLOSED ${e.id} ${e.status} R ${e.rMultiple}`)),
      onLedger: (l) => saveLedger(o.ledgerPath, l),
      onOutage: async (a) => {
        log(`outage ${a.kind} (${Math.round(a.downMs / 1000)} s)`);
        await tell(a.kind === "error" ? errorMessage(a.downMs, a.reason, lang) : recoveredMessage(a.downMs, lang), `connection ${a.kind}`);
      },
    },
    o.nowMs,
  );
  log(`${PA_SYSTEM} monitor started: ${ledger.entries.length} signals in the ledger, refresh ${o.intervalMs ?? PA.REFRESH_MS} ms, monitor only (no orders), UNTESTED`);
  if (!o.telegram.configured) log("WARNING: Telegram is not configured: signals and errors are only logged");

  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (!symbolChecked && feed.tick?.symbol) {
        symbolChecked = true;
        if (o.symbol && feed.tick.symbol !== o.symbol) log(`WARNING: the bridge serves ${feed.tick.symbol} but MT5_SYMBOL is ${o.symbol}; set the same name in mt5_bridge/.env`);
      }
      await monitor.step();
    } catch (err) {
      log(`monitor step failed: ${err instanceof Error ? err.message : "error"}`);
    } finally {
      busy = false;
    }
  }, o.intervalMs ?? PA.REFRESH_MS);
  try {
    await feed.run(o.signal);
  } finally {
    clearInterval(timer);
    saveLedger(o.ledgerPath, ledger);
  }
  return { monitor, feed };
}

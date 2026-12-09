/**
 * The R003 monitor core: ties the feed, the detector, the Forward Ledger and the outage watchdog together.
 * Framework-free; the standalone process (pa_monitor/run.mts) and the Next.js server both drive it by calling
 * step() on feed events and about once a second. It publishes a signal at most once per setup id (the ledger
 * is the dedupe, kept on disk by the caller), resolves open signals on every quote, and never places an order.
 */
import { evaluatePa, closedBars } from "./engine";
import type { PaFeed } from "./feed";
import { Ledger, type LedgerEntry } from "./ledger";
import { OutageWatch, type OutageAction } from "./outage";
import { PA_TFS } from "./params";
import type { PaSignal, PaState } from "./types";

export interface MonitorHooks {
  onSignal?: (entry: LedgerEntry, signal: PaSignal, state: PaState) => void | Promise<void>;
  onClosed?: (closed: LedgerEntry[]) => void | Promise<void>;
  /** The ledger changed: persist it. */
  onLedger?: (ledger: Ledger) => void | Promise<void>;
  onOutage?: (action: OutageAction) => void | Promise<void>;
}

export class PaMonitor {
  state: PaState | null = null;
  /** Increments every time the detector reran (not for quote-only refreshes of the shown state). */
  evals = 0;
  readonly watch = new OutageWatch();
  private sig = "";
  private evaluatedAt = 0;

  readonly feed: PaFeed;
  readonly ledger: Ledger;
  private hooks: MonitorHooks;
  private nowMs: () => number;

  // (no constructor parameter properties: the tests run TypeScript in strip-only mode)
  constructor(feed: PaFeed, ledger: Ledger, hooks: MonitorHooks = {}, nowMs: () => number = Date.now) {
    this.feed = feed;
    this.ledger = ledger;
    this.hooks = hooks;
    this.nowMs = nowMs;
  }

  /** One pass. Safe to call often: the detector only reruns when a closed bar changed or a second passed. */
  async step(): Promise<PaState | null> {
    const now = this.nowMs();
    const nowSec = Math.floor(now / 1000);
    if (!this.feed.live) {
      this.watch.markDown(now);
      for (const a of this.watch.check(now, this.feed.downReason ?? "no data")) await this.hooks.onOutage?.(a);
      return this.state;
    }
    for (const a of this.watch.markUp(now)) await this.hooks.onOutage?.(a);
    const t = this.feed.tick;
    if (!t) return this.state;

    const closed = this.ledger.resolve(t.bid, t.ask, nowSec, this.feed.bars.M1);
    if (closed.length) {
      await this.hooks.onClosed?.(closed);
      await this.hooks.onLedger?.(this.ledger);
    }

    const sig = PA_TFS.map((tf) => closedBars(this.feed.bars[tf], tf, nowSec).at(-1)?.time ?? 0).join(",");
    if (sig === this.sig && now - this.evaluatedAt < 1000 && this.state) {
      // Keep the quote in the shown state current without rerunning the detector.
      this.state = { ...this.state, bid: t.bid, ask: t.ask, spread: Math.round((t.ask - t.bid) * 100) / 100, nowSec };
      return this.state;
    }
    this.sig = sig;
    this.evaluatedAt = now;
    this.evals++;
    this.state = evaluatePa({ bars: this.feed.bars, nowSec, bid: t.bid, ask: t.ask, lastSignalAt: this.ledger.lastSignalAt() });
    const s = this.state.signal;
    if (s && this.ledger.add(s, nowSec)) {
      const entry = this.ledger.entries[this.ledger.entries.length - 1];
      await this.hooks.onLedger?.(this.ledger);
      await this.hooks.onSignal?.(entry, s, this.state);
    }
    return this.state;
  }
}

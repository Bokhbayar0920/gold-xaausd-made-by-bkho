/**
 * Forward Ledger of R003: every published signal and how it ended (TP, SL, EXPIRED). Pure and serialisable;
 * the monitor process stores it as JSON. It is the only evidence this UNTESTED system can produce: it records
 * what the monitor published at the moment it published it, with the published levels. A monitor does not
 * trade, so "fills" are assumed at the published entry (BUY at the ask, SELL at the bid); exits are read from the
 * quote that would close the trade (BUY: bid, SELL: ask). A published signal never changes.
 */
import type { Candle } from "../../../types";
import { PA, PA_REGISTRY_ID, PA_SYSTEM } from "./params";
import type { PaBasis } from "./explain";
import type { PaSignal, Side } from "./types";

export type LedgerStatus = "OPEN" | "TP" | "SL" | "EXPIRED";

export interface LedgerEntry {
  id: string;
  side: Side;
  sweepTf: "M15" | "M30";
  publishedAtSec: number;
  publishedAt: string;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  rewardToRisk: number;
  risk: number;
  /** Spread at publication: SELL exits on M1 bars (bid) are shifted by it to read the ask. */
  spread: number;
  keyZone: string;
  /** The structure behind the signal (absent in ledgers written before it was kept). */
  basis?: PaBasis;
  status: LedgerStatus;
  closedAtSec?: number;
  closePrice?: number;
  /** Result in R: TP = +R:R, SL = -1, EXPIRED = the open P/L at the expiry quote. */
  rMultiple?: number;
}

export interface LedgerFile {
  version: 1;
  system: string;
  registryId: string;
  entries: LedgerEntry[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export class Ledger {
  entries: LedgerEntry[];

  constructor(entries: LedgerEntry[] = []) {
    this.entries = entries;
  }

  static fromJson(text: string): Ledger {
    const v = JSON.parse(text) as Partial<LedgerFile>;
    if (v.version !== 1 || !Array.isArray(v.entries)) throw new Error("Not a Forward Ledger file.");
    return new Ledger(v.entries);
  }

  toJson(): string {
    const file: LedgerFile = { version: 1, system: PA_SYSTEM, registryId: PA_REGISTRY_ID, entries: this.entries };
    return JSON.stringify(file, null, 1);
  }

  has(id: string): boolean {
    return this.entries.some((e) => e.id === id);
  }

  /** Epoch seconds of the newest published signal per side (for the 4 h cooldown). */
  lastSignalAt(): Partial<Record<Side, number>> {
    const out: Partial<Record<Side, number>> = {};
    for (const e of this.entries) out[e.side] = Math.max(out[e.side] ?? 0, e.publishedAtSec);
    return out;
  }

  /** Records a signal once; a second offer of the same id (a restart, a repeat cycle) returns false. */
  add(s: PaSignal, nowSec: number): boolean {
    if (this.has(s.id)) return false;
    this.entries.push({
      id: s.id,
      side: s.side,
      sweepTf: s.sweepTf,
      publishedAtSec: nowSec,
      publishedAt: new Date(nowSec * 1000).toISOString(),
      entry: s.entry,
      stopLoss: s.stopLoss,
      takeProfit: s.takeProfit,
      rewardToRisk: s.rewardToRisk,
      risk: s.risk,
      spread: s.spread,
      keyZone: `${s.keyZone.tf} ${s.keyZone.low.toFixed(2)}-${s.keyZone.high.toFixed(2)}`,
      basis: { keyZone: s.keyZone, sweep: s.sweep, bos: s.bos, zone: s.zone, trigger: s.trigger },
      status: "OPEN",
    });
    return true;
  }

  /**
   * Closes open signals. First the CLOSED M1 bars after the publication minute, oldest first (so a stop or target
   * touched while the monitor was blind, or between two polls, is still found; a bar that touches both counts as the
   * stop); then the current quote; then the 24 h expiry. Bars are bid prices: a SELL reads the ask as bid + the
   * spread it was published with. Returns the entries closed now.
   */
  resolve(bid: number, ask: number, nowSec: number, m1: Candle[] = []): LedgerEntry[] {
    const closed: LedgerEntry[] = [];
    const finish = (e: LedgerEntry, status: LedgerStatus, price: number, at: number, r: number) => {
      e.status = status;
      e.closePrice = price;
      e.closedAtSec = at;
      e.rMultiple = r;
      closed.push(e);
    };
    for (const e of this.entries) {
      if (e.status !== "OPEN") continue;
      const buy = e.side === "BUY";
      const expiry = e.publishedAtSec + PA.EXPIRY_HOURS * 3600;
      for (const b of m1) {
        if (b.time < e.publishedAtSec || b.time + 60 > nowSec || b.time + 60 > expiry) continue;
        const hitSl = buy ? b.low <= e.stopLoss : b.high + e.spread >= e.stopLoss;
        const hitTp = buy ? b.high >= e.takeProfit : b.low + e.spread <= e.takeProfit;
        if (hitSl) finish(e, "SL", e.stopLoss, b.time + 60, -1);
        else if (hitTp) finish(e, "TP", e.takeProfit, b.time + 60, e.rewardToRisk);
        if (e.status !== "OPEN") break;
      }
      if (e.status !== "OPEN") continue;
      const px = buy ? bid : ask; // the price a close would get
      const hitSl = buy ? px <= e.stopLoss : px >= e.stopLoss;
      const hitTp = buy ? px >= e.takeProfit : px <= e.takeProfit;
      if (hitSl) finish(e, "SL", e.stopLoss, nowSec, -1);
      else if (hitTp) finish(e, "TP", e.takeProfit, nowSec, e.rewardToRisk);
      else if (nowSec >= expiry) finish(e, "EXPIRED", px, nowSec, r2((buy ? px - e.entry : e.entry - px) / e.risk));
    }
    return closed;
  }

  stats() {
    const done = this.entries.filter((e) => e.status !== "OPEN");
    const sum = done.reduce((a, e) => a + (e.rMultiple ?? 0), 0);
    return {
      published: this.entries.length,
      open: this.entries.length - done.length,
      tp: done.filter((e) => e.status === "TP").length,
      sl: done.filter((e) => e.status === "SL").length,
      expired: done.filter((e) => e.status === "EXPIRED").length,
      netR: r2(sum),
      avgR: done.length ? r2(sum / done.length) : null,
    };
  }
}

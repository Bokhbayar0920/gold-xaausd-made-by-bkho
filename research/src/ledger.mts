// The first-observed ledger: one immutable record per distinct setup, written at the moment a live user could first
// have seen it. Phase 01 found that the production scan can show a setup ~150 bars AFTER its trigger (an earlier same-
// pattern setup hid it until it left the 150-bar window) and that a closed market delays evaluation. Those setups are
// real engine output but were not observable at their trigger, so they are labelled, never silently mixed in:
//   first-observed   seen on the first poll after its trigger bar closed, within the alert freshness window
//   closure-delayed  first poll after the trigger bar, but the market was closed, so the wall-clock delay is above the window
//   retrospective    first seen on a later poll (it appeared late)
// Records are priced with ONE pinned spread (no live-spread repaint) and are never rewritten: the file is a SHA-256 hash
// chain, and writing a ledger that already exists with different content is refused.
import { mkdirSync, writeFileSync } from "node:fs";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "../../lib/candles.ts";
import { scan, type Kind } from "./audits.mts";
import { sliceAt, type Series } from "./feed.mts";
import { REPORTS, canonical, sha256 } from "./meta.mts";
import { PROTOCOL } from "./protocol.mts";
import { segmentOf } from "./seal.mts";

export type Observation = "first-observed" | "closure-delayed" | "retrospective";

export interface SetupRecord {
  type: "setup";
  id: string;
  kind: Kind;
  tf: ChartTimeframe;
  pattern: string;
  side: "long" | "short";
  /** Open time (UTC s) of the trigger bar and the moment it closed. */
  triggerBarTime: number;
  triggerCloseTime: number;
  /** The poll (UTC s) on which the setup was first seen, and how many polls after the first possible one. */
  firstObservedAt: number;
  pollLag: number;
  /** Seconds between the trigger bar's close and the poll that first showed the setup. */
  wallLagSec: number;
  observation: Observation;
  /** The levels as first shown, priced with spreadUsd. Never updated. */
  entry: number;
  stop: number;
  target: number;
  spreadUsd: number;
  segment: "development" | "sealed";
}

export function classify(pollLag: number, wallLagSec: number, alertWindowSec: number = PROTOCOL.alertWindowSec): Observation {
  if (pollLag > 0) return "retrospective";
  return wallLagSec > alertWindowSec ? "closure-delayed" : "first-observed";
}

/** Replay the unchanged engine poll by poll (each bar's open) and record every setup once, at its first sight. */
export function buildRecords(kind: Kind, trade: Series, dir: Series, spread: number, cutEpoch: number, opts: { from?: number; to?: number } = {}): SetupRecord[] {
  const period = TIMEFRAME_SECONDS[trade.tf];
  const index = new Map<number, number>();
  trade.candles.forEach((c, k) => index.set(c.time, k));
  const from = opts.from ?? PROTOCOL.warmupPolls;
  const to = opts.to ?? trade.candles.length;
  const seen = new Set<string>();
  const out: SetupRecord[] = [];
  for (let k = from; k < to; k++) {
    const now = trade.candles[k].time + 1;
    const a = sliceAt(trade, now);
    const d = sliceAt(dir, now);
    if (a.bars.length < 200 || d.bars.length < 60) continue;
    for (const c of scan(kind, trade.tf, a.bars, d.bars, now, spread).cands) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const ti = index.get(c.barTime);
      if (ti === undefined || ti + 1 < from) continue; // triggered before the replay began: not first-observed by this run
      const pollLag = k - (ti + 1);
      const wallLagSec = trade.candles[k].time - (c.barTime + period);
      out.push({
        type: "setup",
        id: c.id,
        kind,
        tf: trade.tf,
        pattern: c.pattern,
        side: c.side,
        triggerBarTime: c.barTime,
        triggerCloseTime: c.barTime + period,
        firstObservedAt: now,
        pollLag,
        wallLagSec,
        observation: classify(pollLag, wallLagSec),
        entry: c.entry,
        stop: c.stop,
        target: c.target,
        spreadUsd: spread,
        segment: segmentOf(c.barTime + period, cutEpoch),
      });
    }
  }
  return out.sort((x, y) => x.firstObservedAt - y.firstObservedAt || (x.id < y.id ? -1 : 1));
}

const ZERO = "0".repeat(64);

/** Header + records as JSON lines, each carrying the hash of its content chained to the previous line's hash. */
export function chainLines(header: Record<string, unknown>, records: SetupRecord[]): string[] {
  let prev = ZERO;
  const lines: string[] = [];
  const push = (row: Record<string, unknown>) => {
    const hash = sha256(prev + canonical(row));
    lines.push(JSON.stringify({ ...row, prevHash: prev, hash }));
    prev = hash;
  };
  push({ type: "header", ...header, records: records.length });
  records.forEach((r, seq) => push({ ...r, seq }));
  return lines;
}

/** Recompute the chain. Any edited, removed, inserted or reordered line is reported. */
export function verifyLines(lines: string[]): { ok: boolean; error?: string } {
  let prev = ZERO;
  for (let n = 0; n < lines.length; n++) {
    const row = JSON.parse(lines[n]) as Record<string, unknown>;
    const { hash, prevHash, ...rest } = row;
    if (prevHash !== prev) return { ok: false, error: `line ${n + 1}: broken link` };
    if (hash !== sha256(prev + canonical(rest))) return { ok: false, error: `line ${n + 1}: content does not match its hash` };
    prev = hash as string;
  }
  return { ok: true };
}

/** A ledger may be created once. Re-running an identical replay is a no-op; different content is refused, never overwritten. */
export function writeDecision(existing: string | null, next: string): "create" | "unchanged" {
  if (existing === null) return "create";
  if (existing === next) return "unchanged";
  throw new Error("ledger already exists with different content: refusing to rewrite an immutable record");
}

export function writeLedgerOnce(name: string, existing: string | null, text: string): "create" | "unchanged" {
  const decision = writeDecision(existing, text);
  if (decision === "create") {
    mkdirSync(new URL("ledger/", REPORTS), { recursive: true });
    writeFileSync(new URL(`ledger/${name}`, REPORTS), text);
  }
  return decision;
}

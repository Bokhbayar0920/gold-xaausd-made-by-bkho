/**
 * Read-only view of the Forward Ledger the R003 monitor process (pa_monitor/run.mts) keeps on disk.
 * The website never writes it: the monitor process is the only publisher. Server-only.
 */
import "server-only";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { Ledger, type LedgerEntry } from "../signal/v2/pa/ledger";

export const PA_LEDGER_PATH = process.env.PA_LEDGER_PATH?.trim() || resolve(process.cwd(), "pa_monitor", "data", "ledger.json");

export interface LedgerView {
  /** False when the file does not exist on THIS machine (the monitor runs on the VPS, the site may not). */
  available: boolean;
  entries: LedgerEntry[];
  stats: ReturnType<Ledger["stats"]> | null;
}

let cache: { mtime: number; view: LedgerView } | null = null;

export function readPaLedger(path: string = PA_LEDGER_PATH): LedgerView {
  try {
    if (!existsSync(path)) return { available: false, entries: [], stats: null };
    const mtime = statSync(path).mtimeMs;
    if (cache && cache.mtime === mtime) return cache.view;
    const l = Ledger.fromJson(readFileSync(path, "utf8"));
    const view = { available: true, entries: l.entries.slice(-100).reverse(), stats: l.stats() };
    cache = { mtime, view };
    return view;
  } catch {
    return { available: false, entries: [], stats: null };
  }
}

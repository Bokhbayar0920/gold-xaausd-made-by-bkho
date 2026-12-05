// Shared helpers for the research environment: hashing, canonical JSON, the simulation notice, and the one way
// reports are written (always under research/reports, always labelled as a simulation on demo data).
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

export const REPORTS = new URL("../reports/", import.meta.url);

export const sha256 = (d: string | Uint8Array) => createHash("sha256").update(d).digest("hex");

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, sortKeys(x)]),
        )
      : v;

/** JSON with sorted keys: the same value always gives the same bytes, so the same hash. */
export const canonical = (v: unknown) => JSON.stringify(sortKeys(v));

/** Line endings differ between checkouts (git autocrlf); hash text with LF so a hash means the same everywhere. */
export const normText = (s: string) => s.replace(/\r\n/g, "\n");

export const PROVENANCE = "MetaQuotes-Demo (MT5 build 6368) XAUUSD history fetched 2026-12-04; bars are BID-based; spread fields are not a cost series";
export const SIMULATION_NOTICE =
  "OFFLINE RESEARCH SIMULATION on demo-feed history. Not verified real-world trading performance, not a live signal, not the public track record.";

/** Write a research report: stamped with the notice and the data provenance. */
export function writeReport(name: string, body: Record<string, unknown>) {
  mkdirSync(REPORTS, { recursive: true });
  writeFileSync(new URL(name, REPORTS), JSON.stringify({ _meta: { notice: SIMULATION_NOTICE, provenance: PROVENANCE }, ...body }, null, 2) + "\n");
}

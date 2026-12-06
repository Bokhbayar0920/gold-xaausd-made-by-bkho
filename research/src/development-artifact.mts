// Phase 08.6.1: fail closed before any replay reads a candle file.
// This is the Phase 08.6 byte-bounded pre-2020 H1 prefix, documented in docs/PROJECT_STATE.md.
// The mixed research/data/raw/H1.json is exposed and must not be opened by this workflow.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

// Resolve at runtime so the web server can build without bundling any ignored artifact.
export const APPROVED_H1_PREFIX = resolve(process.cwd(), "research", "data", "fred", "phase-08-6", "H1-pre-2020-last800.json");
export const APPROVED_H1_SHA256 = "266f22a914b0b22a07ca0e74307d034f76a8b1356c9db2795fbfd71b06a921f9";
export const PREFIX_STOP_SERVER_EPOCH = 1577836800; // 2020-01-01 00:00 server clock, far before the reserve.

/** Checks the requested and real paths before any file content is read. */
export function assertApprovedDevelopmentPath(candidate: string, approved: string, canonicalize: (path: string) => string = realpathSync): void {
  const requested = resolve(candidate);
  const allowed = resolve(approved);
  if (requested !== allowed || requested.includes(`${sep}raw${sep}`)) throw new Error("unapproved or mixed research file");
  if (resolve(canonicalize(requested)) !== allowed) throw new Error("development artifact redirects to another file");
}

/** Validate a synthetic or approved development artifact without inspecting a mixed source file. */
export function parseVerifiedDevelopmentH1(text: string, sha256: string, maxServerEpoch: number): { meta: { point: number }; rows: number[][] } {
  if (createHash("sha256").update(text).digest("hex") !== sha256.toLowerCase()) throw new Error("development artifact hash mismatch");
  const data = JSON.parse(text) as { meta?: { point?: number }; rows?: number[][] };
  if (!Number.isFinite(maxServerEpoch) || !Number.isFinite(data.meta?.point) || !Array.isArray(data.rows) || data.rows.length === 0) throw new Error("invalid development artifact metadata");
  let previous = -Infinity;
  for (const row of data.rows) {
    if (!Array.isArray(row) || row.length < 7 || !row.every(Number.isFinite) || row[0] <= previous || row[0] >= maxServerEpoch) throw new Error("development artifact crosses its time boundary or has invalid rows");
    previous = row[0];
  }
  return data as { meta: { point: number }; rows: number[][] };
}

/** Only this pinned, pre-2020 artifact may supply candles to the ALFRED context replay. */
export function readVerifiedDevelopmentH1(candidate = APPROVED_H1_PREFIX, read: (path: string) => string = (p) => readFileSync(p, "utf8"), canonicalize: (path: string) => string = realpathSync) {
  assertApprovedDevelopmentPath(candidate, APPROVED_H1_PREFIX, canonicalize);
  return parseVerifiedDevelopmentH1(read(candidate), APPROVED_H1_SHA256, PREFIX_STOP_SERVER_EPOCH);
}

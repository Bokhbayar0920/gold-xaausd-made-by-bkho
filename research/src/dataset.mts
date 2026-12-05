// What the research is frozen against: the production source files and the raw dataset, by SHA-256.
import { existsSync, readFileSync } from "node:fs";
import { normText, sha256 } from "./meta.mts";

const ROOT = new URL("../../", import.meta.url);
const RAW = new URL("../data/raw/", import.meta.url);

/** Production code (and the golden snapshot) the research calls or mirrors. Research never edits them. */
export const SOURCE_FILES = [
  "lib/signal/setups/engine.ts",
  "lib/signal/setups/range-engine.ts",
  "lib/signal/setups/detectors.ts",
  "lib/signal/setups/ta.ts",
  "lib/signal/setups/types.ts",
  "lib/signal/indicators.ts",
  "lib/signal/calendar.ts",
  "lib/signal/modes.ts",
  "lib/candles.ts",
  "lib/types.ts",
  "lib/alerts.ts",
  "lib/server/mt5.ts",
  "tests/fixtures/strict-golden.json",
  "tests/fixtures/make-strict-golden.mts",
] as const;

export const RAW_FILES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"] as const;

export const readSource = (rel: string) => readFileSync(new URL(rel, ROOT), "utf8");

export function hashSources(): Record<string, string> {
  return Object.fromEntries(SOURCE_FILES.map((f) => [f, sha256(normText(readSource(f)))]));
}

/** Hash of every raw history file plus the fetch manifest; null if the (git-ignored) data is not on this machine. */
export function hashRawData(): Record<string, string> | null {
  if (!existsSync(new URL("H1.json", RAW))) return null;
  const out: Record<string, string> = {};
  for (const n of RAW_FILES) out[`${n}.json`] = sha256(readFileSync(new URL(`${n}.json`, RAW)));
  out["fetch-manifest.json"] = sha256(readFileSync(new URL("fetch-manifest.json", RAW)));
  return out;
}

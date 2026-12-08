// Deep Research Engine, P4: reads the admitted sources into DeepInputs. Bars come only through the development gate (loader.mts); counts
// of rows dropped after the cut are kept, their values are never read. ALFRED files are NOT read: the FRED terms are not cleared, so the
// Fundamental module receives no data (registry status "withheld-terms").
import { existsSync, readFileSync } from "node:fs";
import { cftcGoldObservations, parseVerifiedCftcGoldCsv } from "../src/cftc-import.mts";
import { hashRawData } from "../src/dataset.mts";
import { normText, sha256 } from "../src/meta.mts";
import { FILE_TFS, PAIR_TFS, type DeepInputs, type FileTf } from "./assemble.mts";
import { prepare } from "./context.mts";
import { fromCftcObservation } from "./evidence.mts";
import { loadCut } from "./gate.mts";
import { FILE_TF, crossUrl, loadDevelopment, xauUrl } from "./loader.mts";
import { FRED_TERMS_CLEARED } from "./registry.mts";

export const REGISTRY_URL = new URL("../reports/deep-source-registry.json", import.meta.url);
export const CFTC_URL = new URL("../data/cftc/phase-08-9/cmx-gold-dec2019-verified.csv", import.meta.url);

export interface LoadedInputs {
  inputs: DeepInputs;
  /** SHA-256 of every input file read; the raw-history pins come from dataset.mts. */
  hashes: { rawHistory: Record<string, string> | null; xagusd: Record<string, string>; cftc: string | null; registry: string };
  /** Rows dropped by the development gate per series: counted, never inspected. */
  droppedAfterCut: Record<string, number>;
}

export function registryStatuses(): { statuses: Record<string, string>; sha: string } {
  const text = readFileSync(REGISTRY_URL, "utf8");
  const reg = JSON.parse(text) as { sources: Array<{ id: string; status: string }> };
  // tracked text: hashed with LF line endings so the hash is the same on every checkout (autocrlf)
  return { statuses: Object.fromEntries(reg.sources.map((s) => [s.id, s.status])), sha: sha256(normText(text)) };
}

export function loadInputs(): LoadedInputs {
  const cut = loadCut();
  const { statuses, sha } = registryStatuses();
  const droppedAfterCut: Record<string, number> = {};
  const xau: DeepInputs["xau"] = {};
  const xag: DeepInputs["xag"] = {};
  const xagHashes: Record<string, string> = {};
  for (const f of FILE_TFS) {
    const id = `xauusd-${f.toLowerCase()}`;
    if (statuses[id] !== "admitted" || !existsSync(xauUrl(f))) continue;
    const l = loadDevelopment(xauUrl(f), "XAUUSD", FILE_TF[f], cut.epoch);
    droppedAfterCut[id] = l.droppedAfterCut;
    xau[f] = prepare(l.series);
  }
  for (const f of PAIR_TFS) {
    const id = `xagusd-${f.toLowerCase()}`;
    if (statuses[id] !== "admitted" || !existsSync(crossUrl("XAGUSD", f))) continue;
    const l = loadDevelopment(crossUrl("XAGUSD", f), "XAGUSD", FILE_TF[f as FileTf], cut.epoch);
    droppedAfterCut[id] = l.droppedAfterCut;
    xag[f] = prepare(l.series);
    xagHashes[`XAGUSD_${f}.json`] = sha256(readFileSync(crossUrl("XAGUSD", f)));
  }
  let cftc: ReturnType<typeof fromCftcObservation>[] = [];
  let cftcHash: string | null = null;
  if (statuses["cftc-cmx-gold-verified-2019-12"] === "admitted" && existsSync(CFTC_URL)) {
    const text = readFileSync(CFTC_URL, "utf8");
    cftc = cftcGoldObservations(parseVerifiedCftcGoldCsv(text)).observations.map(fromCftcObservation);
    cftcHash = sha256(text);
  }
  return {
    inputs: { cutEpoch: cut.epoch, cutUtc: cut.utc, xau, xag, cftc, alfred: [], termsCleared: FRED_TERMS_CLEARED, registry: statuses },
    hashes: { rawHistory: hashRawData(), xagusd: xagHashes, cftc: cftcHash, registry: sha },
    droppedAfterCut,
  };
}

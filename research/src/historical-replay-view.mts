// Server-side presentation adapter for the existing guarded educational replay.
// It returns only bounded drawing coordinates and as-of context, never source rows or OHLC data.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CFTC_GOLD_NAMES, cftcGoldObservations, parseVerifiedCftcGoldCsv } from "./cftc-import.mts";
import { walkContext, type ContextStep } from "./context-replay.mts";
import { readVerifiedDevelopmentH1 } from "./development-artifact.mts";
import { CPIAUCSL, DFII10, PAYEMS, december2019FomcStatement, parseAlfredInitialCsv, parseBroadDollarInitialCsv, toObservations } from "./fred-import.mts";
import type { Series } from "./feed.mts";
import type { Observation } from "./market-context.mts";
import { serverOffsetHours } from "./time.mts";
import type { Candle } from "../../lib/types.ts";

const cut = Date.parse("2020-01-01T00:00:00Z") / 1000;
const devCut = Date.parse("2024-05-12T00:00:00Z") / 1000;
const dataRoot = resolve(process.cwd(), "research", "data");
const fred = join(dataRoot, "fred", "phase-08-6");
const usd = join(dataRoot, "fred", "phase-08-7");
const events = join(dataRoot, "fred", "phase-08-8");
const cftc = join(dataRoot, "cftc", "phase-08-9");
const expected = { fundamental: ["DFII10", "CPIAUCSL", "PAYEMS", "FOMC-target-range"], sentiment: [...CFTC_GOLD_NAMES], intermarket: ["DTWEXBGS"] };

function requireTrue(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
function pinned(path: string, sha: string): string {
  const value = readFileSync(path, "utf8");
  requireTrue(createHash("sha256").update(value).digest("hex") === sha, "historical source hash mismatch");
  return value;
}
function readme(path: string, required: string[]): void {
  const text = readFileSync(path, "utf8");
  requireTrue(required.every((part) => text.includes(part)), "historical source provenance mismatch");
}
function admitted(rows: ReturnType<typeof parseAlfredInitialCsv>, category: "fundamental" | "intermarket" = "fundamental"): Observation[] {
  requireTrue(rows.every((r) => r.date >= "2009-01-01" && r.date < "2024-05-12" && r.vintageStart !== null && r.vintageStart < "2024-05-12" && r.availableAt !== null && r.availableAt <= devCut), "historical source date boundary mismatch");
  const result = toObservations(rows, category);
  requireTrue(result.excluded.length === 0 && result.observations.length === rows.length && result.observations.every((o) => !("lean" in o)), "historical source observations excluded");
  return result.observations;
}

export interface HistoricalReplayData { steps: ContextStep[]; candles: Candle[]; first: number; }

export function loadHistoricalReplay(): HistoricalReplayData {
  // Fail closed on the approved development artifact before opening other source files.
  const raw = readVerifiedDevelopmentH1();
  requireTrue(raw.rows.length >= 600 && raw.rows.every((r) => r[0] < cut), "approved development window unavailable");
  readme(join(fred, "README-2019.txt"), ["Series ID: DFII10", "Output Format: Observations, Initial Release Only", "Board of Governors of the Federal Reserve System (US)", "H.15 Selected Interest Rates", "Percent", "Daily"]);
  const realYield = admitted(parseAlfredInitialCsv(pinned(join(fred, "DFII10-initial-development.csv"), "278687acbf59f5c03e177d08286bbb3d23384454b701170f24ca1837112e6ffe"), DFII10));
  readme(join(usd, "README.txt"), ["Series ID: DTWEXBGS", "Output Format: Observations, Initial Release Only", "Board of Governors of the Federal Reserve System (US)", "H.10 Foreign Exchange Rates", "Daily"]);
  const broadUsd = admitted(parseBroadDollarInitialCsv(pinned(join(usd, "DTWEXBGS-initial-development.csv"), "65d821bbcf6159d24c4bd11c5fc8219079c16f9e18d5dad3b5cbcd4ce934e76b")), "intermarket");
  const economic = [CPIAUCSL, PAYEMS].flatMap((meta) => {
    readme(join(events, `${meta.id}-README.txt`), [`Series ID: ${meta.id}`, "Output Format: Observations, Initial Release Only", "U.S. Bureau of Labor Statistics", "Monthly", "Seasonally Adjusted"]);
    const sha = meta.id === "CPIAUCSL" ? "38ee201bb7bf16724229da95da1e39aaee481200b3e5f530d872e1850da6d921" : "16a0fef4c2694e5ebdc5a0ef1a39b629fcd8e27a28bfc5b658f9e1de9dc5d836";
    return admitted(parseAlfredInitialCsv(pinned(join(events, `${meta.id}-initial-development.csv`), sha), meta));
  });
  const reports = parseVerifiedCftcGoldCsv(pinned(join(cftc, "cmx-gold-dec2019-verified.csv"), "ccd65c0349d6437626c4da489d6ee7ae5517c770dcde94f310499484f237462e"));
  requireTrue(reports.length === 5 && reports.every((r) => r.reportDate >= "2019-12-03" && r.reportDate <= "2019-12-31" && r.releaseDate !== null), "CFTC dated-report coverage mismatch");
  const positioning = cftcGoldObservations(reports);
  requireTrue(positioning.excluded.length === 0 && positioning.observations.length === 20, "CFTC dated-report observations excluded");
  const rows = raw.rows.slice(-600);
  const series: Series = {
    tf: "1H",
    candles: rows.map(([t, open, high, low, close]) => ({ time: t - serverOffsetHours(t) * 3600, open, high, low, close })),
    spreadUsd: rows.map((r) => Math.round(r[6] * raw.meta.point * 100) / 100),
    offsetHours: rows.map((r) => serverOffsetHours(r[0])),
  };
  const steps = walkContext(series, cut, { stride: 1, window: 500, external: [...realYield, ...broadUsd, ...economic, december2019FomcStatement(), ...positioning.observations], expected });
  requireTrue(steps.length === 600 && steps.every((s, i) => s.now === series.candles[i].time + 3600 && s.now <= cut), "historical replay chronology mismatch");
  // Start before December's dated releases so missing states and publication transitions are visible.
  return { steps, candles: series.candles, first: 200 };
}

export function historicalFrame(data: HistoricalReplayData, requested: number) {
  requireTrue(Number.isSafeInteger(requested) && requested >= 0 && requested < data.steps.length - data.first, "invalid historical replay step");
  const index = data.first + requested;
  const { now, context } = data.steps[index];
  const shown = data.candles.slice(Math.max(0, index - 79), index + 1);
  requireTrue(shown.every((c) => c.time + 3600 <= now), "future candle in presentation");
  const low = Math.min(...shown.map((c) => c.low));
  const high = Math.max(...shown.map((c) => c.high));
  const y = (v: number) => Math.round(116 - ((v - low) / (high - low || 1)) * 108);
  const bars = shown.map((c, i) => ({ x: i * 8 + 4, top: y(c.high), bottom: y(c.low), bodyTop: y(Math.max(c.open, c.close)), bodyBottom: y(Math.min(c.open, c.close)), rising: c.close >= c.open }));
  const categories = Object.fromEntries(Object.entries(context.categories).map(([cat, list]) => [cat, list.map((o) => {
    if (!("availableAt" in o)) return { name: o.name, status: "missing", reason: o.reason };
    requireTrue(o.availableAt <= now && o.observedAt <= now, "future observation in presentation");
    return { name: o.name, status: o.status, value: o.value, observedAt: new Date(o.observedAt * 1000).toISOString(), availableAt: new Date(o.availableAt * 1000).toISOString(), source: o.source, limitations: o.limitations };
  })]));
  return { step: requested, total: data.steps.length - data.first, clock: new Date(now * 1000).toISOString(), bars, categories };
}

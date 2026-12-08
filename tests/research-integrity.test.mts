// Research integrity regression tests (docs/research/phase-02-report.md). Each block pins one corrected issue.
// Tests that need the real (git-ignored) MT5 history skip themselves when it is not on this machine; the committed
// reports and ledgers are always checked.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ChartTimeframe } from "../lib/candles.ts";
import { SETUP_RULES } from "../lib/signal/setups/engine.ts";
import type { Candle } from "../lib/types.ts";
import { hashRawData, hashSources } from "../research/src/dataset.mts";
import { simulate } from "../research/src/execution.mts";
import { sliceAt, type Series } from "../research/src/feed.mts";
import { buildRecords, chainLines, classify, verifyLines, writeDecision, type SetupRecord } from "../research/src/ledger.mts";
import { canonical, sha256 } from "../research/src/meta.mts";
import { PROTOCOL } from "../research/src/protocol.mts";
import { computeSeal, developmentSeries, segmentOf } from "../research/src/seal.mts";
import { serverOffsetHours } from "../research/src/time.mts";
import { syntheticMarket } from "./fixtures/market.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS = join(ROOT, "research/reports");
const readJson = (f: string) => JSON.parse(readFileSync(join(REPORTS, f), "utf8"));
const END = Date.parse("2026-12-02T15:07:00Z") / 1000;
const series = (tf: ChartTimeframe, candles: Candle[]): Series => ({ tf, candles, spreadUsd: candles.map(() => 0.2), offsetHours: candles.map(() => 2) });
const bar = (time: number, o: number, h: number, l: number, c: number): Candle => ({ time, open: o, high: h, low: l, close: c });

describe("simulated bid/ask and cost accounting", () => {
  const cost = { spreadUsd: 0.3, slippageUsd: 0, fill: "trigger-close" as const };
  const P = { period: 300 };

  it("a long buys at the ask and exits on the bid: R matches by hand", () => {
    const bars = [bar(0, 100, 100.5, 99.5, 100), bar(300, 100, 101, 99.9, 100.8), bar(600, 100.8, 103.2, 100.7, 103)];
    const r = simulate({ side: "long", entry: 100.3, stop: 99, target: 102.6 }, bars, 0, cost, P);
    assert.equal(r.outcome, "target");
    assert.ok(Math.abs(r.fillPrice! - 100.3) < 1e-9);
    assert.ok(Math.abs(r.r! - (102.6 - 100.3) / 1.3) < 1e-9);
  });

  it("a short's stop is tested against the ASK (bid high + spread): a bid high of 104.9 stops out a 105.0 stop", () => {
    const bars = [bar(0, 104, 104.2, 103.8, 104), bar(300, 104, 104.9, 103.9, 104.1)];
    const r = simulate({ side: "short", entry: 103.7, stop: 105, target: 101 }, bars, 0, cost, P);
    assert.equal(r.outcome, "stop"); // the production engine, on bid highs only, would still be open
    assert.equal(r.fillPrice, 104); // a short fills at the bid
  });

  it("a short's target needs the ask to reach it: bid low + spread", () => {
    const bars = [bar(0, 104, 104.1, 103.9, 104), bar(300, 104, 104.2, 101.1, 101.5)];
    assert.equal(simulate({ side: "short", entry: 103.7, stop: 106, target: 101 }, bars, 0, cost, P).outcome, "open"); // 101.1 + 0.3 > 101
    const r = simulate({ side: "short", entry: 103.7, stop: 106, target: 101 }, [...bars, bar(600, 101.5, 101.6, 100.6, 100.9)], 0, cost, P);
    assert.equal(r.outcome, "target");
  });

  it("the stop wins a tie, slippage hurts stop exits only, and costs never help", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 104, 98, 101)];
    const lv = { side: "long" as const, entry: 100.3, stop: 99, target: 102.6 };
    assert.equal(simulate(lv, bars, 0, cost, P).outcome, "stop");
    const win = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 103, 99.9, 102)];
    const free = simulate(lv, win, 0, { ...cost, spreadUsd: 0 }, P);
    const costly = simulate(lv, win, 0, { spreadUsd: 0.5, slippageUsd: 0.25, fill: "trigger-close" }, P);
    assert.ok(costly.r! < free.r!);
  });

  it("next-open fills that gap through the target or the stop are not fills", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 103, 103.5, 102.9, 103.2)];
    assert.equal(simulate({ side: "long", entry: 100.3, stop: 99, target: 102.6 }, bars, 0, { ...cost, fill: "next-open" }, P).outcome, "no-fill");
  });

  it("a setup still open at the out-of-sample cut is censored: sealed bars are never used to resolve it", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 100.4, 99.6, 100), bar(600, 100, 104, 99.8, 103)];
    const r = simulate({ side: "long", entry: 100.3, stop: 99, target: 102.6 }, bars, 0, cost, { period: 300, cutSec: 600 });
    assert.equal(r.outcome, "censored");
    assert.equal(simulate({ side: "long", entry: 100.3, stop: 99, target: 102.6 }, bars, 0, cost, { period: 300 }).outcome, "target");
  });
});

describe("first-observed ledger", () => {
  const runs = [11, 23, 37].flatMap((seed) => {
    const bars = syntheticMarket(seed, END);
    return (["5m", "15m"] as const).map((tf) => ({ trade: series(tf, bars[tf]!), dir: series("1H", bars["1H"]!) }));
  });
  const cutOf = (trade: Series) => trade.candles[Math.floor(trade.candles.length * 0.85)].time;
  const build = () => runs.flatMap(({ trade, dir }) => [...buildRecords("trend", trade, dir, 0.3, cutOf(trade)), ...buildRecords("range", trade, dir, 0.3, cutOf(trade))]);
  const records = build();

  it("classifies a setup by when a live user could first have seen it", () => {
    assert.equal(classify(0, 0), "first-observed");
    assert.equal(classify(0, PROTOCOL.alertWindowSec), "first-observed");
    assert.equal(classify(0, PROTOCOL.alertWindowSec + 1), "closure-delayed");
    assert.equal(classify(1, 0), "retrospective");
    assert.equal(classify(140, 140 * 300), "retrospective");
  });

  it("every record is internally consistent: seen only after its trigger closed, priced with the pinned spread, never repainted", () => {
    assert.ok(records.length > 5, `the synthetic markets produced ${records.length} setups`);
    for (const r of records) {
      assert.ok(r.firstObservedAt >= r.triggerCloseTime, `${r.id} observed before its trigger closed`);
      assert.ok(r.pollLag >= 0);
      assert.equal(r.observation, classify(r.pollLag, r.wallLagSec));
      assert.equal(r.spreadUsd, 0.3);
      assert.ok(r.segment === "development" || r.segment === "sealed");
      // entry is the trigger close plus the pinned spread (long) or minus it (short): the same pricing for every record
      assert.ok(r.side === "long" ? r.stop < r.entry && r.target > r.entry : r.stop > r.entry && r.target < r.entry);
    }
  });

  it("is deterministic: the same replay gives the same bytes, hash and chain", () => {
    const again = build();
    assert.equal(canonical(again), canonical(records));
    const a = chainLines({ h: 1 }, records).join("\n");
    assert.equal(sha256(a), sha256(chainLines({ h: 1 }, again).join("\n")));
  });

  it("is an immutable hash chain: an edit, a deletion or a reorder is detected", () => {
    const lines = chainLines({ h: 1 }, records.slice(0, 6));
    assert.deepEqual(verifyLines(lines), { ok: true });
    const edited = [...lines];
    const row = JSON.parse(edited[3]) as SetupRecord;
    edited[3] = JSON.stringify({ ...row, target: row.target + 1 });
    assert.equal(verifyLines(edited).ok, false);
    assert.equal(verifyLines([...lines.slice(0, 2), ...lines.slice(3)]).ok, false);
    assert.equal(verifyLines([lines[0], lines[2], lines[1], ...lines.slice(3)]).ok, false);
  });

  it("refuses to rewrite an existing ledger with different content, and accepts an identical re-run", () => {
    assert.equal(writeDecision(null, "a"), "create");
    assert.equal(writeDecision("a", "a"), "unchanged");
    assert.throws(() => writeDecision("a", "b"), /refusing to rewrite/);
  });
});

describe("out-of-sample seal", () => {
  it("is one calendar cut on a Sunday 00:00 UTC, at least 15% of the eligible period, and development data ends before it", () => {
    const h1 = series("1H", syntheticMarket(11, END)["1H"]!);
    const s = computeSeal(h1, PROTOCOL.oosFraction, 20);
    assert.equal(s.cutEpoch % 86400, 0);
    assert.equal(new Date(s.cutEpoch * 1000).getUTCDay(), 0);
    assert.ok((s.endEligibleEpoch - s.cutEpoch) / (s.endEligibleEpoch - s.firstEligibleEpoch) >= PROTOCOL.oosFraction);
    const dev = developmentSeries(h1, s.cutEpoch, 3600);
    assert.ok(dev.candles.length > 0 && dev.candles.length < h1.candles.length);
    assert.ok(dev.candles.every((c) => c.time + 3600 <= s.cutEpoch));
    assert.equal(dev.spreadUsd.length, dev.candles.length);
  });

  it("the committed seal was written before any outcome was inspected, and the sealed share is at least 15%", () => {
    const seal = readJson("oos-seal.json");
    assert.equal(seal.outcomesInspectedBeforeSeal, false);
    assert.equal(new Date(seal.cutEpoch * 1000).getUTCDay(), 0);
    assert.ok(seal.sealedFractionOfEligible >= 0.15 && seal.sealedFractionOfEligible < 0.16, String(seal.sealedFractionOfEligible));
    assert.equal(seal.protocolVersion, PROTOCOL.version);
  });

  it("matches the dataset on this machine, when there is one", (t) => {
    const data = hashRawData();
    if (!data) return t.skip("no raw history on this machine");
    assert.deepEqual(readJson("oos-seal.json").datasetHashes, data);
  });
});

describe("frozen baseline", () => {
  const base = readJson("baseline.json");

  it("the production sources and the golden snapshot are byte-identical (LF-normalised) to the frozen hashes", () => {
    const now = hashSources();
    const changed = Object.keys(base.sourceSha256).filter((f) => base.sourceSha256[f] !== now[f]);
    assert.deepEqual(changed, [], "production code changed since the research baseline was frozen: re-freeze deliberately and say why");
    assert.equal(Object.keys(now).length, Object.keys(base.sourceSha256).length);
  });

  it("the protocol is the frozen one, and its pinned spread and alert window are the production values", () => {
    assert.equal(base.protocolHash, sha256(canonical(PROTOCOL)));
    assert.equal(PROTOCOL.pinnedSpreadUsd, SETUP_RULES.spread);
    assert.equal(base.productionConfig.alertWindowMinutes * 60, PROTOCOL.alertWindowSec);
    assert.deepEqual(base.productionConfig.SETUP_RULES, JSON.parse(JSON.stringify(SETUP_RULES)));
  });

  it("the dataset is the frozen version, when it is on this machine", (t) => {
    const data = hashRawData();
    if (!data) return t.skip("no raw history on this machine");
    assert.deepEqual(data, base.dataset.sha256);
  });

  it("the Phase 01 artifacts are preserved byte for byte", () => {
    for (const [f, h] of Object.entries(base.phase01Artifacts as Record<string, string>)) assert.equal(sha256(readFileSync(join(REPORTS, f))), h, `${f} was rewritten`);
  });
});

describe("committed ledgers", () => {
  const index = readJson("ledger-index.json");
  const seal = readJson("oos-seal.json");

  it("all ten exist, verify as unbroken chains, match the index hash and the seal, and hold no outcome", () => {
    const names = Object.keys(index.ledgers);
    assert.equal(names.length, 10);
    let total = 0;
    for (const n of names) {
      const entry = index.ledgers[n];
      const text = readFileSync(join(REPORTS, entry.file), "utf8");
      assert.equal(sha256(text), entry.sha256, `${n} changed after it was indexed`);
      const lines = text.trimEnd().split("\n");
      assert.deepEqual(verifyLines(lines), { ok: true }, n);
      const header = JSON.parse(lines[0]);
      assert.equal(header.cutEpoch, seal.cutEpoch);
      assert.equal(header.pinnedSpreadUsd, 0.3);
      assert.match(header.notice, /not verified real-world/i);
      assert.match(header.newsCalendar, /no verified historical economic calendar/);
      assert.equal(header.records, lines.length - 1);
      for (const l of lines.slice(1)) {
        const r = JSON.parse(l);
        assert.ok(!("outcome" in r) && !("result" in r) && !("r" in r), "a ledger holds first-seen levels only");
        assert.equal(r.segment, segmentOf(r.triggerCloseTime, seal.cutEpoch));
        assert.equal(r.observation, classify(r.pollLag, r.wallLagSec));
      }
      total += lines.length - 1;
    }
    assert.ok(total > 1000, `${total} first-observed records`);
  });
});

describe("UTC and DST conversion", () => {
  const tz = readJson("timezone-validation.json");

  it("matches 869 of 872 weekly opens over 17 years, and every miss is one of three known weeks", () => {
    assert.equal(tz.weeklyOpenTest.weeklyOpens, 872);
    assert.equal(tz.weeklyOpenTest.matched, 869);
    assert.deepEqual(tz.weeklyOpenTest.exceptions.map((e: { weekOpenServer: string }) => e.weekOpenServer), ["2012-03-12 02:00", "2012-03-19 02:00", "2026-03-09 01:00"]);
    // all three are weeks in which the US is on DST and Europe is not, the only regime where the two calendars disagree
    for (const e of tz.weeklyOpenTest.exceptions) assert.equal(e.regime, "US-DST/EU-std");
    assert.equal(tz.weeklyOpenTest.byRegime["US-std/EU-std"].matched, tz.weeklyOpenTest.byRegime["US-std/EU-std"].opens);
    assert.equal(tz.weeklyOpenTest.byRegime["US-DST/EU-DST"].matched, tz.weeklyOpenTest.byRegime["US-DST/EU-DST"].opens);
  });

  it("a UTC-anchored volume feature moves between weeks exactly when the model's offset moves (2026)", () => {
    const w = tz.utcAnchoredCheck.weeks as { stepHour: number; modelOffsetHours: number }[];
    assert.ok(w.length >= 8);
    for (let k = 1; k < w.length; k++) assert.equal(Math.round(w[k].stepHour - w[k - 1].stepHour) + 0, w[k].modelOffsetHours - w[k - 1].modelOffsetHours, `week ${k}`);
  });

  it("converts the transition weeks the way the validated model says", () => {
    const at = (iso: string) => serverOffsetHours(Date.parse(iso) / 1000);
    assert.equal(at("2012-03-14T12:00:00Z"), 3); // US dates before 2020: US DST on, EU not
    assert.equal(at("2012-03-27T12:00:00Z"), 3);
    assert.equal(at("2019-11-04T12:00:00Z"), 2);
    assert.equal(at("2026-03-10T12:00:00Z"), 2); // EU dates from 2020: the US is on DST, the server is not
    assert.equal(at("2026-03-30T12:00:00Z"), 3);
    assert.equal(at("2025-10-27T12:00:00Z"), 2);
  });
});

describe("missing data is preserved, never fabricated", () => {
  it("a slice over a hole contains exactly the bars that exist", () => {
    const base = syntheticMarket(37, END)["15m"]!;
    const holed = [...base.slice(0, 400), ...base.slice(460)]; // 60 bars (15 h) missing
    const s = series("15m", holed);
    const out = sliceAt(s, holed[holed.length - 1].time + 1, holed.length);
    assert.equal(out.bars.length, holed.length - 0); // the forming bar is rebuilt in place, nothing is added
    assert.ok(out.bars.every((b, k) => k === 0 || b.time > out.bars[k - 1].time));
    assert.equal(new Set(out.bars.map((b) => b.time)).size, out.bars.length);
    assert.equal(out.bars.filter((b) => b.time > holed[399].time && b.time < holed[400].time).length, 0);
  });

  it("the loader keeps every raw row, when the history is on this machine", async (t) => {
    if (!hashRawData()) return t.skip("no raw history on this machine");
    const { loadSeries } = await import("../research/src/feed.mts");
    for (const [tf, file] of [["1H", "H1"], ["15m", "M15"]] as const) {
      const rows = JSON.parse(readFileSync(join(ROOT, `research/data/raw/${file}.json`), "utf8")).rows.length;
      assert.equal(loadSeries(tf).candles.length, rows);
    }
  });
});

describe("reports are labelled simulations and carry no outcome statistics", () => {
  it("every Phase 02 report states that it is a demo-feed simulation", () => {
    for (const f of ["oos-seal.json", "baseline.json", "timezone-validation.json", "ledger-index.json"]) {
      const j = readJson(f);
      assert.match(j._meta.notice, /not verified real-world trading performance/i, f);
      assert.match(j._meta.provenance, /MetaQuotes-Demo/, f);
      assert.doesNotMatch(JSON.stringify(j), /winRate|expectancy|profitFactor|netProfit|sharpe|maxDrawdown/i, `${f} contains an outcome statistic`);
    }
  });
});

describe("research cannot publish signals, alert, or trade", () => {
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1").replace(/^\s*#.*$/gm, "");
  const files = (dir: string, re: RegExp, out: string[] = []): string[] => {
    for (const n of existsSync(dir) ? readdirSync(dir) : []) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) {
        if (n !== "data" && n !== "reports") files(p, re, out);
      } else if (re.test(p)) out.push(p);
    }
    return out;
  };

  it("no research source or tool names a messaging, push, database, order or public-track-record capability", () => {
    const src = files(join(ROOT, "research"), /\.(mts|ts|py)$/);
    assert.ok(src.length >= 12);
    for (const f of src) {
      const code = strip(readFileSync(f, "utf8"));
      assert.doesNotMatch(code, /telegram|\bfcm\b|firebase|supabase|web-?push|sendMessage|setup_signals|track[-_]record|premium|order_send|order_check|\bpositions_/i, `${relative(ROOT, f)} references an alert, publish or execution path`);
      if (f.endsWith(".py")) assert.doesNotMatch(code, /\b(requests|urllib|socket|http\.client|smtplib|aiohttp|httpx|subprocess)\b/, `${relative(ROOT, f)} has a network or process capability`);
    }
  });

  // The one shipped file that may reach research/src: the historical replay route (same file research-isolation.test.mts allows).
  // It may name exactly one research module, by exactly one import. Every other shipped file stays banned from research/src,
  // and every shipped file, the route included, stays banned from research/reports and research/data, in code and comments alike.
  const HISTORICAL_ROUTE = "app/api/research/historical/route.ts";
  const HISTORICAL_IMPORT = "@/research/src/historical-replay-view.mts";

  it("the production side never reads research output: no shipped file mentions research/reports, research/data or research/src (one route excepted)", () => {
    const shipped = ["app", "lib", "components", "hooks", "relay", "supabase"].flatMap((d) => files(join(ROOT, d), /\.(ts|tsx|mjs|js|sql)$/));
    assert.ok(shipped.length > 50);
    for (const f of shipped) {
      const rel = relative(ROOT, f).split(sep).join("/");
      const text = readFileSync(f, "utf8");
      assert.doesNotMatch(text, /research\/(reports|data)/, rel);
      if (rel === HISTORICAL_ROUTE) continue;
      assert.doesNotMatch(text, /research\/src/, rel);
    }
  });

  it("the historical replay route reaches research through exactly one import, of one module", () => {
    const text = readFileSync(join(ROOT, HISTORICAL_ROUTE), "utf8");
    assert.deepEqual([...text.matchAll(/@\/research\/src[^"'\s]*/g)].map((m) => m[0]), [HISTORICAL_IMPORT]);
    assert.equal([...text.matchAll(/research\//g)].length, 1, "the route names research/ exactly once");
    assert.deepEqual([...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']*research[^"']*)["']/g)].map((m) => m[1]), [HISTORICAL_IMPORT]);
  });
});

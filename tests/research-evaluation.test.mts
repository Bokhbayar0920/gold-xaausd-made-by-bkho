// Phase 03 regression tests (docs/research/phase-03-report.md). Every accounting correction is pinned by a hand calculation.
// The v1 results are asserted next to the v2 ones so the difference is visible and the v1 module is proven unchanged.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Candle } from "../lib/types.ts";
import { summarizeTrades, type Trade } from "../research/src/evaluation.mts";
import { simulate } from "../research/src/execution.mts";
import { simulateV2, type CostModelV2 } from "../research/src/execution2.mts";
import { canonical, normText, sha256 } from "../research/src/meta.mts";
import { PROTOCOL } from "../research/src/protocol.mts";
import { PROTOCOL_V2 } from "../research/src/protocol2.mts";
import { clusterBootstrap, maxDrawdown, mean, profitFactor, weekOf, wilson } from "../research/src/stats.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS = join(ROOT, "research/reports");
const readJson = (f: string) => JSON.parse(readFileSync(join(REPORTS, f), "utf8"));
const bar = (time: number, o: number, h: number, l: number, c: number): Candle => ({ time, open: o, high: h, low: l, close: c });
const P = { period: 300 };
const cost = (over: Partial<CostModelV2> = {}): CostModelV2 => ({ spreadUsd: 0.3, slippageUsd: 0, commissionUsd: 0, fill: "trigger-close", ...over });
const LONG = { side: "long" as const, entry: 100.3, stop: 99, target: 102.6 }; // risk 1.3
const SHORT = { side: "short" as const, entry: 103.7, stop: 105, target: 101 }; // risk 1.3
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

describe("commission", () => {
  it("is charged once per round trip, in dollars per ounce, on wins and losses: (2.30 - 0.07) / 1.3 and (-1.30 - 0.07) / 1.3", () => {
    const win = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 103, 99.9, 102)];
    near(simulateV2(LONG, win, 0, cost({ commissionUsd: 0.07 }), P).r, (2.3 - 0.07) / 1.3);
    const loss = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 100.1, 98.5, 99)];
    near(simulateV2(LONG, loss, 0, cost({ commissionUsd: 0.07 }), P).r, (-1.3 - 0.07) / 1.3);
    near(simulateV2(LONG, loss, 0, cost(), P).r, -1); // without commission the stop is exactly -1R
  });
  it("v1 had no commission term at all (the module is unchanged)", () => {
    const win = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 103, 99.9, 102)];
    near(simulate(LONG, win, 0, { spreadUsd: 0.3, slippageUsd: 0, fill: "trigger-close" }, P).r, 2.3 / 1.3);
  });
});

describe("gap beyond the stored stop", () => {
  it("long: a bar that opens at 97.5 exits at 97.5, a -2.8 / 1.3 loss; v1 booked exactly -1R at the stored stop", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 97.5, 98, 97, 97.8)];
    const v2 = simulateV2(LONG, bars, 0, cost(), P);
    assert.equal(v2.outcome, "stop");
    assert.equal(v2.gap, true);
    assert.equal(v2.exitPrice, 97.5);
    near(v2.r, (97.5 - 100.3) / 1.3);
    near(simulate(LONG, bars, 0, { spreadUsd: 0.3, slippageUsd: 0, fill: "trigger-close" }, P).r, -1);
  });
  it("long with 0.10 slippage: fill 100.4, gap exit 97.4, loss 3.0 / 1.3", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 97.5, 98, 97, 97.8)];
    const r = simulateV2(LONG, bars, 0, cost({ slippageUsd: 0.1 }), P);
    near(r.fillPrice, 100.4);
    near(r.exitPrice, 97.4);
    near(r.r, (97.4 - 100.4) / 1.3);
  });
  it("short: a bar opening at 106 has an ask of 106.3, so the buy-back is 106.3: loss 2.3 / 1.3", () => {
    const bars = [bar(0, 104, 104.2, 103.8, 104), bar(300, 106, 106.5, 105.5, 106.2)];
    const r = simulateV2(SHORT, bars, 0, cost(), P);
    assert.equal(r.outcome, "stop");
    assert.equal(r.fillPrice, 104);
    near(r.exitPrice, 106.3);
    near(r.r, (104 - 106.3) / 1.3);
  });
  it("an ordinary intrabar stop still exits at the stored stop (plus slippage): -1R", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 100.1, 98.5, 99)];
    const r = simulateV2(LONG, bars, 0, cost(), P);
    assert.equal(r.gap, false);
    near(r.r, -1);
  });
  it("a favourable gap past the target fills the limit at the open: long sells at the 103 bid", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 103, 103.5, 102.9, 103.2)];
    const r = simulateV2(LONG, bars, 0, cost(), P);
    assert.equal(r.outcome, "target");
    near(r.r, (103 - 100.3) / 1.3);
  });
});

describe("market entries always fill (v1 'no-fill' removed gap losers and winners)", () => {
  const next = (over: Partial<CostModelV2> = {}) => cost({ fill: "next-open", ...over });
  it("next-open fill 97.5 + 0.3 = 97.8 is already beyond the stop: stopped on that bar at the 97.5 bid, a loss of 0.3 / 1.3", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 97.5, 98, 97, 97.8)];
    const v2 = simulateV2(LONG, bars, 0, next(), P);
    assert.equal(v2.outcome, "stop");
    near(v2.fillPrice, 97.8);
    near(v2.r, (97.5 - 97.8) / 1.3);
    assert.equal(simulate(LONG, bars, 0, { spreadUsd: 0.3, slippageUsd: 0, fill: "next-open" }, P).outcome, "no-fill");
  });
  it("next-open at 103 (past the target) is not dropped either: bought at 103.3, sold at the 103 bid, a loss of 0.3 / 1.3", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 103, 103.5, 102.9, 103.2)];
    const r = simulateV2(LONG, bars, 0, next(), P);
    assert.equal(r.outcome, "target");
    near(r.r, (103 - 103.3) / 1.3);
  });
  it("a normal next-open trade is evaluated from the fill bar itself", () => {
    const bars = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100.1, 103, 100, 102)];
    const r = simulateV2(LONG, bars, 0, next(), P);
    near(r.fillPrice, 100.4);
    near(r.r, (102.6 - 100.4) / 1.3);
  });
});

describe("the sealed-period boundary and unresolved observations", () => {
  const A = [bar(0, 100, 100.2, 99.9, 100), bar(300, 100, 100.6, 99.8, 100.3), bar(600, 100.3, 100.5, 100, 100.2)];
  it("a next-open fill that needs a bar closing after the cut is censored, not read from the sealed bars", () => {
    const sealed = [...A, bar(900, 100.2, 104, 100, 103)];
    // trigger bar 600 closes at 900 = the cut; the fill bar (900) closes at 1200, after it
    const r = simulateV2(LONG, sealed, 2, cost({ fill: "next-open" }), { ...P, cutSec: 900 });
    assert.equal(r.outcome, "censored");
    assert.equal(r.fillPrice, null);
  });
  it("a setup open at the cut is censored and the result is identical with or without the sealed bars", () => {
    const sealed = [...A, bar(900, 100.2, 104, 100, 103)];
    const dev = simulateV2(LONG, A, 0, cost(), { ...P, cutSec: 900 });
    const full = simulateV2(LONG, sealed, 0, cost(), { ...P, cutSec: 900 });
    assert.equal(dev.outcome, "censored");
    assert.deepEqual(full, dev);
  });
  it("running out of data is censored, never 'open'; 'open' is only a trade still unresolved after the horizon, with a mark", () => {
    assert.equal(simulateV2(LONG, A, 0, cost(), P).outcome, "censored"); // 400-bar horizon needs 400 bars
    const r = simulateV2(LONG, A, 0, cost(), { ...P, horizon: 2 });
    assert.equal(r.outcome, "open");
    assert.equal(r.r, null);
    near(r.markR, (100.2 - 100.3) / 1.3); // last bar's bid close 100.2 against the 100.3 fill
  });
  it("a bar that does not exist for the fill is censored, not a fill at an invented price", () => {
    assert.equal(simulateV2(LONG, A.slice(0, 1), 0, cost({ fill: "next-open" }), P).outcome, "censored");
  });
  it("a zero-risk record is invalid, not a division by zero", () => {
    assert.equal(simulateV2({ ...LONG, stop: 100.3 }, A, 0, cost(), P).outcome, "invalid");
  });
});

describe("statistics", () => {
  it("profit factor, drawdown, mean and Wilson interval match hand values", () => {
    near(profitFactor([2, -1, -1, 3]), 2.5);
    assert.equal(profitFactor([1, 2]), null);
    near(maxDrawdown([1, -2, -1, 3, -4]), 4); // cumulative 1,-1,-2,1,-3 against the peak of 1
    near(mean([1, 2, 3, 4]), 2.5);
    const [lo, hi] = wilson(5, 10);
    assert.ok(lo > 0.23 && lo < 0.24 && hi > 0.76 && hi < 0.77, `${lo} ${hi}`);
  });
  it("weeks start on Monday 00:00 UTC", () => {
    assert.equal(weekOf(Date.parse("2026-12-04T15:00:00Z") / 1000), Date.parse("2026-11-30T00:00:00Z") / 1000);
    assert.equal(weekOf(Date.parse("2026-11-30T00:00:00Z") / 1000), Date.parse("2026-11-30T00:00:00Z") / 1000);
  });
  it("the cluster bootstrap is deterministic, and an all-equal sample has a zero-width interval", () => {
    const v = [1, -1, 2, -0.5, 0.3, 0.8];
    const c = [1, 1, 2, 2, 3, 3];
    assert.deepEqual(clusterBootstrap(v, c, 200, 7, mean), clusterBootstrap(v, c, 200, 7, mean));
    const same = clusterBootstrap([0.5, 0.5, 0.5, 0.5], [1, 1, 2, 3], 100, 7, mean);
    assert.equal(same.lo, 0.5);
    assert.equal(same.hi, 0.5);
    assert.equal(clusterBootstrap([1, 2], [1, 1], 100, 7, mean).lo, null); // one cluster: no interval
  });
  it("a cell with fewer than 30 resolved trades gets counts only: no interval and no inference", () => {
    const t = (r: number, i: number): Trade => ({ id: String(i), side: "long", pattern: "p", triggerBarTime: i * 86400, exitTime: i * 86400 + 3600, result: { outcome: r > 0 ? "target" : "stop", fillPrice: 1, exitPrice: 1, r, exitIndex: 1, gap: false, markR: null } });
    const s = summarizeTrades([t(1, 1), t(-1, 2), t(2, 3)], false) as Record<string, unknown>;
    assert.equal(s.resolved, 3);
    assert.equal(s.expectancyR95, null);
    assert.equal(s.profitFactor95, null);
    assert.match(String(s.inference), /fewer than 30/);
  });
});

describe("protocol v2 and the frozen Phase 02 artifacts", () => {
  const frozen = readJson("protocol-v2.json");
  const src = (f: string) => sha256(normText(readFileSync(join(ROOT, "research/src", f), "utf8")));

  it("v2 is its own version; v1 and its execution, seal and ledger code are byte-identical to what was frozen", () => {
    assert.equal(PROTOCOL.version, 1);
    assert.equal(PROTOCOL_V2.version, 2);
    assert.equal(frozen.protocolHash, sha256(canonical(PROTOCOL_V2)));
    assert.equal(frozen.protocolV1Hash, sha256(canonical(PROTOCOL)));
    assert.equal(readJson("baseline.json").protocolHash, sha256(canonical(PROTOCOL)));
    for (const [f, h] of Object.entries(frozen.v1SourceSha256 as Record<string, string>)) assert.equal(src(f), h, `${f} was edited after protocol v2 was frozen`);
    for (const [f, h] of Object.entries(frozen.v2SourceSha256 as Record<string, string>)) assert.equal(src(f), h, `${f} was edited after protocol v2 was frozen`);
  });
  it("the Phase 02 baseline, seal, ledger index and timezone report are byte-identical to the freeze", () => {
    for (const [f, h] of Object.entries(frozen.phase02ArtifactSha256 as Record<string, string>)) assert.equal(sha256(readFileSync(join(REPORTS, f))), h, `${f} changed`);
  });
  it("the protocol was frozen before any outcome existed and fixes the headline scenario in advance", () => {
    assert.equal(frozen.outcomesComputedBeforeFreeze, false);
    assert.deepEqual(PROTOCOL_V2.headline, { spreadUsd: 0.3, slippageUsd: 0.1, commissionUsd: 0.07, fill: "next-open" });
    assert.ok(PROTOCOL_V2.commissionGridUsd.includes(0));
  });
});

describe("the committed evaluation", () => {
  const path = join(REPORTS, "evaluation.json");
  const ev = existsSync(path) ? readJson("evaluation.json") : null;
  const index = readJson("ledger-index.json").ledgers;

  it("is labelled an offline simulation and covers only the permitted cells: 1H, 30m, 15m, development, no sealed, no 1m or 5m", { skip: !ev }, () => {
    assert.match(ev._meta.notice, /not verified real-world trading performance/i);
    assert.match(ev.note, /OFFLINE HISTORICAL SIMULATION/);
    assert.equal(ev.sealedOutcomesComputed, false);
    assert.equal(ev.m1m5Evaluated, false);
    assert.deepEqual(Object.keys(ev.cells).sort(), ["range:15m", "range:1H", "range:30m", "trend:15m", "trend:1H", "trend:30m"]);
    assert.equal(ev.protocolHash, sha256(canonical(PROTOCOL_V2)));
    assert.equal(ev.cutUtc, readJson("oos-seal.json").cutUtc);
    assert.ok(!("pooled" in ev), "charts must not be pooled");
  });
  it("every cell accounts for each development first-observed setup exactly once, and 15m carries its warning", { skip: !ev }, () => {
    for (const [name, c] of Object.entries(ev.cells) as [string, Record<string, any>][]) {
      const dev = index[name].bySegment.development as number;
      assert.ok(c.developmentFirstObserved <= dev, name); // development includes closure-delayed and retrospective records, which are excluded
      for (const [k, s] of Object.entries(c.scenarios) as [string, Record<string, number>][]) {
        assert.equal(s.setups, c.developmentFirstObserved, `${name} ${k}`);
        assert.equal(s.resolved + s.open + s.censored + s.invalid, s.setups, `${name} ${k}`);
        assert.equal(s.target + s.stop, s.resolved, `${name} ${k}`);
      }
      assert.equal(Boolean(c.warning), name.endsWith("15m"), name);
    }
  });
  it("costs never help: for every cell, the harshest next-open cost scenario does not beat the lightest one", { skip: !ev }, () => {
    for (const [name, c] of Object.entries(ev.cells) as [string, Record<string, any>][]) {
      const a = c.scenarios["spread0.15_slip0_comm0_next-open"];
      const b = c.scenarios["spread1_slip0.25_comm0.07_next-open"];
      if (a.expectancyR !== null && b.expectancyR !== null) assert.ok(b.expectancyR <= a.expectancyR + 0.05, name);
    }
  });
  it("the evaluation script reads the history only through developmentSeries and never names the sealed period's bars", () => {
    const code = readFileSync(join(ROOT, "research/src/run-evaluation.mts"), "utf8");
    assert.match(code, /developmentSeries\(loadSeries\(tf\)/);
    assert.doesNotMatch(code, /segment === "sealed"|"1m"|"5m"/);
  });
});

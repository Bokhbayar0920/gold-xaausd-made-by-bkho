// R003 (XAUUSD_HIGH_PROB_PA_FROZEN): the frozen rules, the detector on synthetic bars, and the no-orders guarantee.
// No market data, no backtest.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { atrSeries, closedBars, evaluatePa, swings, trendOf } from "../lib/signal/v2/pa/engine.ts";
import { PA, PA_REGISTRY_ID, PA_SYSTEM } from "../lib/signal/v2/pa/params.ts";
import { buyScenario, FLIP, sellScenario, type ScenarioOptions } from "./fixtures/pa-fixtures.mts";

const ROOT = new URL("../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, ROOT), "utf8");
const FROZEN = JSON.parse(read("pa_monitor/FROZEN.json"));

const run = (s = buyScenario(), extra: Partial<Parameters<typeof evaluatePa>[0]> = {}) => evaluatePa({ bars: s.bars, nowSec: s.now, bid: s.bid, ask: s.ask, ...extra });
const buy = (o: ScenarioOptions = {}, extra = {}) => run(buyScenario(o), extra);

describe("R003 frozen rules", () => {
  it("params.ts equals the constants of FROZEN.json, key by key", () => {
    assert.deepEqual({ ...PA }, FROZEN.constants);
  });

  it("FROZEN.json is the file registered in the research log (LF-normalised sha256)", () => {
    const hash = createHash("sha256").update(read("pa_monitor/FROZEN.json").replace(/\r\n/g, "\n")).digest("hex");
    const entries = read("evaluation/research-log/LOG.jsonl").trim().split("\n").map((l) => JSON.parse(l));
    const reg = entries.find((e) => e.type === "register" && e.id === PA_REGISTRY_ID);
    assert.ok(reg, "R003 is registered");
    assert.ok(String(reg.rules).includes(hash), "the registered rules name the file's current sha256: FROZEN.json was edited after the freeze");
  });

  it("states what it is: monitor only, no orders, no backtest, UNTESTED", () => {
    assert.equal(FROZEN.system_name, PA_SYSTEM);
    assert.equal(FROZEN.mode, "telegram_monitor_only");
    assert.equal(FROZEN.backtesting_enabled, false);
    assert.match(FROZEN.evidence_status, /^UNTESTED/);
    assert.equal(FROZEN.fixed_setup.allow_dynamic_rule_changes, false);
    assert.equal(FROZEN.risk_management.min_risk_reward_ratio, 2);
    assert.deepEqual(Object.keys(FROZEN.timeframes), ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"]);
  });
});

describe("R003 structure helpers", () => {
  it("swings are strict fractals and confirmed only after 2 bars; trend needs 2 swings per side", () => {
    const s = buyScenario();
    const h4 = closedBars(s.bars.H4, "H4", s.now);
    const sw = swings(h4);
    assert.ok(sw.lows.length >= 2 && sw.highs.length >= 2);
    assert.ok(sw.lows.every((x) => x.i >= 2 && x.i <= h4.length - 3), "no swing in the last 2 bars");
    assert.equal(trendOf(h4), "UP");
    assert.equal(trendOf(h4.slice(0, 6)), "RANGE");
  });

  it("ATR is Wilder's and a forming bar is dropped", () => {
    const b = [0, 1, 2, 3, 4].map((k) => ({ time: k * 60, open: 10, high: 12, low: 8, close: 10 }));
    assert.ok(Number.isNaN(atrSeries(b)[4]));
    const long = Array.from({ length: 20 }, (_, k) => ({ time: k * 60, open: 10, high: 12, low: 8, close: 10 }));
    assert.equal(atrSeries(long)[19], 4);
    assert.equal(closedBars(long, "M1", 19 * 60 + 30).length, 19, "the bar that closes at 20*60 is still forming");
    assert.equal(closedBars(long, "M1", 20 * 60).length, 20);
  });
});

describe("R003 detector", () => {
  it("fires the full BUY setup: sweep, strong BOS, M5 FVG, M1 retest, fixed SL and TP, R:R >= 2", () => {
    const st = buy();
    assert.equal(st.evidence, "UNTESTED");
    assert.equal(st.direction, "BUY");
    const sg = st.signal!;
    assert.ok(sg, st.blockedBy ?? "no signal");
    assert.equal(sg.side, "BUY");
    assert.equal(sg.sweepTf, "M15");
    assert.equal(sg.id, "pa:M15:buy:1699999200");
    assert.equal(sg.entry, 1987.85, "BUY enters at the ask");
    assert.ok(sg.stopLoss < sg.sweep.extreme && sg.sweep.extreme === 1979, "SL is behind the sweep wick");
    assert.ok(Math.abs(sg.sweep.extreme - sg.stopLoss - (PA.SL_BUFFER_ATR_M15 * sg.atrM15 + sg.spread)) <= 0.011, "fixed buffer = 0.20 ATR(M15) + spread");
    assert.equal(sg.takeProfit, 2041, "TP is the next unswept H1/H4/D1 swing high");
    assert.ok(sg.rewardToRisk >= 2 && (sg.takeProfit - sg.entry) / (sg.entry - sg.stopLoss) >= 2);
    assert.equal(sg.zone.kind, "FVG");
    assert.equal(sg.reasons.length, 4);
    assert.deepEqual(st.tf.map((t) => t.tf), ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"]);
    assert.ok(st.tf.filter((t) => ["W1", "D1", "H4", "H1"].includes(t.tf)).every((t) => t.trend === "UP"));
  });

  it("fires the mirrored SELL: sells at the bid, SL above, TP below", () => {
    const st = run(sellScenario());
    assert.equal(st.direction, "SELL");
    const sg = st.signal!;
    assert.ok(sg, st.blockedBy ?? "no signal");
    assert.equal(sg.side, "SELL");
    assert.equal(sg.entry, st.bid, "SELL enters at the bid");
    assert.ok(sg.takeProfit < sg.entry && sg.entry < sg.stopLoss);
    assert.ok(sg.rewardToRisk >= 2);
    assert.equal(sg.sweep.extreme, FLIP - 1979);
    assert.equal(sg.takeProfit, FLIP - 2041 + 0, "the mirrored TP level");
    assert.ok(sg.stopLoss - sg.sweep.extreme >= PA.SL_BUFFER_ATR_M15 * sg.atrM15 + sg.spread - 0.011, "SL is above the swept high by the fixed buffer including the spread");
  });

  it("an M30 sweep + BOS alone is enough (A3)", () => {
    const st = buy({ sweepTf: "M30" });
    assert.ok(st.signal, st.blockedBy ?? "no signal");
    assert.equal(st.signal!.sweepTf, "M30");
    assert.match(st.signal!.id, /^pa:M30:buy:\d+$/);
  });

  it("skips when R:R would be below 2.0", () => {
    const st = buy({ highTop: 2004 });
    assert.equal(st.signal, null);
    assert.match(st.blockedBy ?? "", /R:R/);
    assert.equal(st.gates.find((g) => g.id === "rr")?.ok, false);
  });

  it("skips sideways / disagreeing big timeframes", () => {
    const st = buy({ h1Down: true });
    assert.equal(st.direction, null);
    assert.equal(st.signal, null);
    assert.match(st.blockedBy ?? "", /sideways or disagreement/);
  });

  it("skips a sideways M30 and an opposite M30 BOS before the sweep", () => {
    const flat = buy({ m30Sideways: true });
    assert.equal(flat.signal, null);
    assert.match(flat.blockedBy ?? "", /M30 is sideways/);
    const opp = buy({ m30OppositeBos: true });
    assert.equal(opp.signal, null, "an M30 close below its last swing low just before the sweep blocks the setup");
    assert.equal(opp.progress.find((p) => p.tf === "M15")?.stage, "blocked");
    assert.match(opp.progress.find((p) => p.tf === "M15")?.text ?? "", /opposite BOS/);
  });

  it("an M30 bar still open when the sweep opened is not an 'opposite BOS before the sweep' (D3: closed bars only)", () => {
    const st = buy({ m30StraddleBelow: true });
    assert.ok(st.signal, st.blockedBy ?? st.progress.map((p) => p.text).join(" | "));
    assert.equal(st.progress.find((p) => p.tf === "M15")?.stage, "signal");
  });

  it("skips mid-range / premium entries (H4 discount only)", () => {
    const s = buyScenario();
    const st = run(s, { ask: 2010.2, bid: 2009.9 });
    assert.equal(st.signal, null);
    assert.match(st.blockedBy ?? "", /discount/);
  });

  it("skips when the spread exceeds 10% of the risk", () => {
    const st = buy({ spread: 2 });
    assert.equal(st.signal, null);
    assert.match(st.blockedBy ?? "", /Spread/);
  });

  it("does not signal a late or missing retest, a broken sweep, or inside the cooldown", () => {
    assert.equal(buy({ age: 400 }).signal, null);
    assert.match(buy({ age: 400 }).blockedBy ?? "", /180 s/);
    const none = buy({ noRetest: true });
    assert.equal(none.signal, null);
    assert.equal(none.progress.find((p) => p.tf === "M15")?.stage, "waiting-retest");
    assert.equal(buy({ m1BreaksSweep: true }).signal, null, "an M1 close below the sweep low kills the setup");
    const s = buyScenario();
    assert.equal(run(s, { lastSignalAt: { BUY: s.now - 3600 } }).signal, null);
    assert.match(run(s, { lastSignalAt: { BUY: s.now - 3600 } }).blockedBy ?? "", /4 h/);
    assert.ok(run(s, { lastSignalAt: { BUY: s.now - 5 * 3600 } }).signal, "after the cooldown it may fire again");
  });

  it("is causal: bars that start after `now` and a still-forming bar change nothing", () => {
    const s = buyScenario();
    const base = run(s);
    const future = structuredClone(s.bars);
    future.M1.push({ time: s.now + 60, open: 1900, high: 1900, low: 1850, close: 1850 }, { time: s.now + 120, open: 1850, high: 1990, low: 1850, close: 1990 });
    future.M5.push({ time: s.now + 300, open: 1900, high: 1900, low: 1850, close: 1850 });
    assert.deepEqual(run({ ...s, bars: future }), base);
    const forming = structuredClone(s.bars);
    forming.M1.push({ time: s.now - 10, open: 1987, high: 1987, low: 1700, close: 1700 }); // opened 10 s ago: not closed
    assert.deepEqual(run({ ...s, bars: forming }), base);
  });

  it("returns NO signal and a reason for thin history or a bad quote", () => {
    const s = buyScenario();
    const thin = structuredClone(s.bars);
    thin.W1 = thin.W1.slice(-5);
    assert.equal(run({ ...s, bars: thin }).signal, null);
    assert.match(run(s, { bid: null, ask: null }).blockedBy ?? "", /bid\/ask/);
    assert.equal(run(s, { bid: 1990, ask: 1989 }).signal, null);
  });
});

describe("R003 never places orders", () => {
  const forbidden = [["order", "send"], ["order", "check"], ["order", "calc"], ["trade", "request"], ["positions", "get"]].map(([a, b]) => `${a}_${b}`);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (!["node_modules", "__pycache__", ".venv", "tests", ".logs"].includes(name)) walk(p);
      } else if (/\.(py|ts|tsx|mts|mjs)$/.test(name)) files.push(p);
    }
  };
  for (const d of ["lib/signal/v2/pa", "pa_monitor", "mt5_bridge", "app/api/pa", "app/pa"]) {
    const abs = new URL(d, ROOT);
    if (existsSync(abs)) walk(abs.pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " "));
  }
  for (const f of ["lib/server/mt5.ts", "lib/server/pa-feed.ts", "lib/server/pa-ledger.ts", "lib/server/pa-monitor.ts"]) if (existsSync(new URL(f, ROOT))) files.push(new URL(f, ROOT).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " "));

  it("no trade-request call appears in the monitor, the detector or the bridge", () => {
    assert.ok(files.length >= 4, `scanned ${files.length} files`);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const word of forbidden) assert.ok(!text.includes(word), `${f} mentions ${word}`);
    }
  });
});

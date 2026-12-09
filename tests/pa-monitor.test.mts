// R003 monitor plumbing: outage watchdog, Forward Ledger, SSE feed with reconnect backoff, the monitor core and the
// Telegram texts. Synthetic data and a fake fetch only: no network, no MT5, no Telegram.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKOFF_SECONDS, PaFeed, cleanBars, createSseParser } from "../lib/signal/v2/pa/feed.ts";
import { Ledger } from "../lib/signal/v2/pa/ledger.ts";
import { explainSetup } from "../lib/signal/v2/pa/explain.ts";
import { errorMessage, recoveredMessage, signalMessage } from "../lib/signal/v2/pa/message.ts";
import { PaMonitor } from "../lib/signal/v2/pa/monitor.ts";
import { OutageWatch, type OutageAction } from "../lib/signal/v2/pa/outage.ts";
import { evaluatePa } from "../lib/signal/v2/pa/engine.ts";
import type { PaSignal } from "../lib/signal/v2/pa/types.ts";
import { buyScenario, sellScenario } from "./fixtures/pa-fixtures.mts";

const signalOf = (sell = false): PaSignal => {
  const s = sell ? sellScenario() : buyScenario();
  const st = evaluatePa({ bars: s.bars, nowSec: s.now, bid: s.bid, ask: s.ask });
  assert.ok(st.signal, st.blockedBy ?? "no signal");
  return st.signal;
};

describe("OutageWatch", () => {
  it("is silent under 10 s, sends one error after 10 s, and a recovery only after an error", () => {
    const w = new OutageWatch();
    w.markDown(0);
    assert.deepEqual(w.check(9_000, "x"), []);
    const first = w.check(10_000, "bridge down");
    assert.equal(first.length, 1);
    assert.equal(first[0].kind, "error");
    assert.deepEqual(w.check(20_000, "bridge down"), [], "one message per outage");
    assert.deepEqual(w.markUp(30_000), [{ kind: "recovered", downMs: 30_000 }]);
    const quick = new OutageWatch();
    quick.markDown(0);
    assert.deepEqual(quick.markUp(5_000), [], "a 5 s blip is never announced, so no recovery message either");
  });

  it("rate-limits error messages to one per 300 s even when the link flaps", () => {
    const w = new OutageWatch();
    w.markDown(0);
    assert.equal(w.check(11_000, "a").length, 1);
    w.markUp(12_000);
    w.markDown(20_000);
    assert.deepEqual(w.check(40_000, "b"), [], "second outage inside 300 s: silent");
    assert.deepEqual(w.markUp(41_000), [], "and silent on recovery");
    w.markDown(400_000);
    assert.equal(w.check(412_000, "c").length, 1, "after 300 s a new error is allowed");
  });
});

describe("Forward Ledger", () => {
  it("records a signal once, survives a JSON round trip, and never changes the published levels", () => {
    const sig = signalOf();
    const l = new Ledger();
    assert.equal(l.add(sig, 1000), true);
    assert.equal(l.add(sig, 1005), false, "same id twice (restart / repeat cycle) is refused");
    const again = Ledger.fromJson(l.toJson());
    assert.equal(again.add(sig, 2000), false, "still refused after a restart");
    assert.equal(again.entries.length, 1);
    assert.equal(again.entries[0].entry, sig.entry);
    assert.equal(again.entries[0].takeProfit, sig.takeProfit);
    assert.deepEqual(again.lastSignalAt(), { BUY: 1000 });
    assert.throws(() => Ledger.fromJson("{}"));
  });

  it("closes BUY on the bid and SELL on the ask: TP = +R:R, SL = -1 R, 24 h = EXPIRED at the open P/L", () => {
    const b = signalOf();
    const l = new Ledger();
    l.add(b, 0);
    assert.deepEqual(l.resolve(b.entry + 1, b.entry + 1.3, 60), [], "between SL and TP: open");
    const [tp] = l.resolve(b.takeProfit, b.takeProfit + 0.3, 120);
    assert.equal(tp.status, "TP");
    assert.equal(tp.rMultiple, b.rewardToRisk);

    const sell = signalOf(true);
    const l2 = new Ledger();
    l2.add(sell, 0);
    assert.deepEqual(l2.resolve(sell.entry - 0.3, sell.stopLoss - 1, 60), [], "the SELL is closed on the ask: bid alone does not stop it");
    const [sl] = l2.resolve(sell.stopLoss - 0.3, sell.stopLoss, 90);
    assert.equal(sl.status, "SL");
    assert.equal(sl.rMultiple, -1);

    const l3 = new Ledger();
    l3.add(b, 0);
    assert.deepEqual(l3.resolve(b.entry + 1, b.entry + 1.3, 24 * 3600 - 1), []);
    const [ex] = l3.resolve(b.entry + 1, b.entry + 1.3, 24 * 3600);
    assert.equal(ex.status, "EXPIRED");
    assert.equal(ex.rMultiple, Math.round((100 * 1) / b.risk) / 100);
    assert.deepEqual(l3.stats(), { published: 1, open: 0, tp: 0, sl: 0, expired: 1, netR: ex.rMultiple, avgR: ex.rMultiple });
  });
});

describe("Signal basis (explain)", () => {
  it("the ledger keeps the structure behind each signal, and it survives a JSON round trip", () => {
    const sig = signalOf();
    const l = new Ledger();
    l.add(sig, 1000);
    const back = Ledger.fromJson(l.toJson()).entries[0];
    assert.deepEqual(back.basis, { keyZone: sig.keyZone, sweep: sig.sweep, bos: sig.bos, zone: sig.zone, trigger: sig.trigger });
  });
  it("explains the signal in Mongolian and English with the published prices, and adds no number of its own", () => {
    const sig = signalOf();
    for (const lang of ["mn", "en"] as const) {
      const lines = explainSetup(sig, lang);
      assert.equal(lines.length, 6);
      const text = lines.join(" ");
      for (const v of [sig.entry, sig.stopLoss, sig.takeProfit, sig.sweep.extreme, sig.bos.sweptSwing, sig.keyZone.swingPrice]) assert.ok(text.includes(v.toFixed(2)), `${lang}: ${v}`);
      assert.ok(text.includes(sig.zone.kind));
    }
    assert.match(explainSetup(sig, "mn").join(" "), /BUY/);
  });
});

describe("Forward Ledger resolves on M1 bars, not only on live ticks", () => {
  const m1 = (time: number, low: number, high: number) => ({ time, open: (low + high) / 2, close: (low + high) / 2, low, high });
  const base = (sell = false) => {
    const sig = signalOf(sell);
    const l = new Ledger();
    l.add(sig, 1_000_000);
    return { sig, l };
  };

  it("a stop hit while the monitor was blind is recorded as SL even if price later reaches TP", () => {
    const { sig, l } = base();
    const bars = [
      m1(1_000_020, sig.entry - 0.5, sig.entry + 0.5), // the publication minute's neighbour: nothing
      m1(1_000_080, sig.stopLoss - 0.3, sig.entry), // the outage: SL touched
      m1(1_000_140, sig.entry, sig.takeProfit + 1), // then TP
    ];
    const [e] = l.resolve(sig.takeProfit + 1, sig.takeProfit + 1.3, 1_000_300, bars);
    assert.equal(e.status, "SL");
    assert.equal(e.rMultiple, -1);
    assert.equal(e.closedAtSec, 1_000_140);
  });

  it("a spike through the stop between two polls counts; a bar touching both stop and target counts as the stop", () => {
    const a = base();
    assert.equal(a.l.resolve(a.sig.entry + 1, a.sig.entry + 1.3, 1_000_200, [m1(1_000_080, a.sig.stopLoss - 1, a.sig.entry + 1)])[0].status, "SL");
    const b = base();
    assert.equal(b.l.resolve(b.sig.entry, b.sig.entry + 0.3, 1_000_200, [m1(1_000_080, b.sig.stopLoss - 1, b.sig.takeProfit + 1)])[0].status, "SL", "tie = SL");
  });

  it("ignores bars from before the publication and the bar still forming; a SELL reads the ask (bar + spread)", () => {
    const { sig, l } = base();
    assert.deepEqual(l.resolve(sig.entry, sig.entry + 0.3, 1_000_200, [m1(999_000, sig.stopLoss - 5, sig.takeProfit + 5), m1(1_000_190, sig.stopLoss - 5, sig.entry)]), [], "old bar and the bar that closes after now");
    const s = base(true);
    // bar high + spread reaches the SELL stop only because of the spread
    const stop = s.sig.stopLoss;
    const bar = m1(1_000_080, s.sig.entry - 0.2, stop - s.sig.spread / 2);
    assert.deepEqual(s.l.resolve(s.sig.entry - 0.3, s.sig.entry, 1_000_200, [bar]).map((e) => e.status), ["SL"]);
    const t = base(true);
    assert.deepEqual(t.l.resolve(t.sig.entry - 0.3, t.sig.entry, 1_000_200, [m1(1_000_080, t.sig.takeProfit - t.sig.spread, t.sig.entry - 0.2)]).map((e) => e.status), ["TP"]);
  });

  it("the monitor feeds the ledger the M1 history: SL in an outage, TP quote after the reconnect", async () => {
    const s = buyScenario();
    const feed = new PaFeed({ baseUrl: "http://x", token: "t".repeat(16) });
    feed.bars = structuredClone(s.bars);
    feed.live = true;
    feed.downReason = null;
    feed.tick = { symbol: "XAUUSD", bid: s.bid, ask: s.ask, spread: 0.3, time: null, quietSeconds: 0 };
    let now = s.now * 1000;
    const closed: string[] = [];
    const mon = new PaMonitor(feed, new Ledger(), { onClosed: (c) => void closed.push(...c.map((e) => e.status)) }, () => now);
    await mon.step();
    const e = mon.ledger.entries[0];
    assert.equal(e.status, "OPEN");
    // two minutes later the history (reloaded after reconnect) shows the stop was touched, and the quote now sits at TP
    feed.bars.M1.push({ time: s.now + 60, open: e.entry, high: e.entry + 1, low: e.stopLoss - 1, close: e.stopLoss + 1 }, { time: s.now + 120, open: e.stopLoss + 1, high: e.takeProfit + 1, low: e.stopLoss + 1, close: e.takeProfit });
    feed.tick = { ...feed.tick!, bid: e.takeProfit + 0.5, ask: e.takeProfit + 0.8 };
    now = (s.now + 200) * 1000;
    await mon.step();
    assert.deepEqual(closed, ["SL"]);
  });
});

describe("SSE feed", () => {
  it("parses messages split across chunks and ignores comments", () => {
    const got: [string, string][] = [];
    const push = createSseParser((e, d) => got.push([e, d]));
    push("event: tick\nda");
    push('ta: {"bid":1}\n\n: keep-alive\n\nevent: bars\r\ndata: {"tf":"M1"}\r\n\r\n');
    assert.deepEqual(got, [["tick", '{"bid":1}'], ["bars", '{"tf":"M1"}']]);
  });

  it("cleans bars and merges the last-two-bars updates (replace, append, backfill)", () => {
    assert.equal(cleanBars([{ time: 1, open: 5, high: 4, low: 3, close: 4 }, { time: 2, open: 5, high: 6, low: 4, close: 5 }, { time: 2, open: 5, high: 6, low: 4, close: 5 }, "x"]).length, 1);
    const f = new PaFeed({ baseUrl: "http://x", token: "t".repeat(16) });
    f.bars.M1 = [{ time: 60, open: 1, high: 2, low: 0.5, close: 1.5 }, { time: 120, open: 1.5, high: 2, low: 1, close: 1.8 }];
    f.applyBars("M1", [{ time: 120, open: 1.5, high: 2.5, low: 1, close: 2.2 }, { time: 180, open: 2.2, high: 2.3, low: 2, close: 2.1 }]);
    assert.deepEqual(f.bars.M1.map((b) => [b.time, b.close]), [[60, 1.5], [120, 2.2], [180, 2.1]]);
    f.applyBars("M1", [{ time: 90, open: 1.5, high: 1.6, low: 1.4, close: 1.5 }]);
    assert.deepEqual(f.bars.M1.map((b) => b.time), [60, 90, 120, 180], "a late bar lands in order");
  });

  it("loads history, reads the stream, and reconnects with backoff 1, 2, 5, 10, 30, 30 s (reset after data)", async () => {
    const hist = (tf: string) => ({ candles: [{ time: 60, open: 2000, high: 2001, low: 1999, close: 2000 }, { time: 120, open: 2000, high: 2002, low: 1999, close: 2001 }], tf });
    const enc = new TextEncoder();
    const sse = (e: string, d: unknown) => enc.encode(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
    let streamCalls = 0;
    let mode: "fail" | "data" = "fail";
    const fetchFn = (async (url: string) => {
      if (url.includes("/api/candles")) return new Response(JSON.stringify(hist("x")), { status: 200 });
      streamCalls++;
      if (mode === "fail") return new Response("{}", { status: 503 });
      return new Response(new ReadableStream({ start(c) { c.enqueue(sse("tick", { symbol: "XAUUSD", bid: 2000.1, ask: 2000.4, time: null, quiet_seconds: 0 })); c.enqueue(sse("bars", { tf: "M1", candles: [{ time: 180, open: 2001, high: 2003, low: 2000, close: 2002 }] })); c.close(); } }), { status: 200 });
    }) as unknown as typeof fetch;
    const waits: number[] = [];
    const events: string[] = [];
    const ctl = new AbortController();
    const feed = new PaFeed({
      baseUrl: "http://bridge", token: "t".repeat(16), fetchFn,
      sleep: async (ms) => { waits.push(ms / 1000); if (waits.length === 6) mode = "data"; if (waits.length === 8) ctl.abort(); },
      onEvent: (e) => events.push(e),
    });
    await feed.run(ctl.signal);
    assert.deepEqual(waits.slice(0, 6), [1, 2, 5, 10, 30, 30], `backoff ${[...BACKOFF_SECONDS]}`);
    assert.deepEqual(waits.slice(6), [1, 1], "after a connection that delivered data the backoff starts over");
    assert.equal(feed.tick?.bid, 2000.1);
    assert.equal(feed.tick?.spread, 0.3);
    assert.equal(feed.bars.M1.at(-1)?.close, 2002);
    assert.equal(feed.bars.W1.length, 2, "all eight timeframes were loaded");
    assert.equal(feed.live, false, "the stream ended, so the feed is down again until it reconnects");
    assert.ok(events.includes("up") && events.includes("down"));
    assert.ok(streamCalls >= 7);
  });

  it("a down event from the bridge marks the feed down; the next tick brings it back", () => {
    const events: string[] = [];
    const f = new PaFeed({ baseUrl: "http://x", token: "t".repeat(16), onEvent: (e) => events.push(e) });
    const handle = (e: string, d: unknown) => (f as unknown as { handle(e: string, raw: string): void }).handle(e, JSON.stringify(d));
    handle("tick", { symbol: "XAUUSD", bid: 1, ask: 2, quiet_seconds: 0 });
    assert.equal(f.live, true);
    handle("down", { code: "TERMINAL_DISCONNECTED", message: "MetaTrader 5 is not connected to its broker." });
    assert.equal(f.live, false);
    assert.match(f.downReason ?? "", /not connected/);
    handle("tick", { symbol: "XAUUSD", bid: 1, ask: 2, quiet_seconds: 0 });
    assert.equal(f.live, true);
    assert.deepEqual(events.filter((e) => e === "up" || e === "down"), ["up", "down", "up"]);
  });
});

describe("PaMonitor", () => {
  const rig = () => {
    const s = buyScenario();
    const feed = new PaFeed({ baseUrl: "http://x", token: "t".repeat(16) });
    feed.bars = s.bars;
    feed.live = true;
    feed.downReason = null;
    feed.tick = { symbol: "XAUUSD", bid: s.bid, ask: s.ask, spread: 0.3, time: null, quietSeconds: 0 };
    const sent: string[] = [];
    const outages: OutageAction[] = [];
    let now = s.now * 1000;
    const ledger = new Ledger();
    const saves: number[] = [];
    const mon = new PaMonitor(feed, ledger, { onSignal: (e) => void sent.push(e.id), onOutage: (a) => void outages.push(a), onLedger: (l) => void saves.push(l.entries.length) }, () => now);
    return { s, feed, mon, sent, outages, saves, ledger, setNow: (ms: number) => (now = ms), now: () => now };
  };

  it("publishes a signal once; repeat cycles and a restart with the stored ledger send nothing", async () => {
    const r = rig();
    await r.mon.step();
    await r.mon.step();
    assert.deepEqual(r.sent, ["pa:M15:buy:1699999200"]);
    assert.deepEqual(r.saves, [1]);
    // restart: a new monitor, the ledger reloaded from disk
    const reloaded = Ledger.fromJson(r.ledger.toJson());
    const sent2: string[] = [];
    const mon2 = new PaMonitor(r.feed, reloaded, { onSignal: (e) => void sent2.push(e.id) }, r.now);
    await mon2.step();
    assert.deepEqual(sent2, []);
    // and even with an EMPTY ledger an old retest is not re-sent: it is older than 180 s
    r.setNow(r.now() + 200_000);
    const mon3 = new PaMonitor(r.feed, new Ledger(), { onSignal: (e) => void sent2.push(e.id) }, r.now);
    await mon3.step();
    assert.deepEqual(sent2, []);
  });

  it("closes the open signal when the quote reaches TP", async () => {
    const r = rig();
    const closed: string[] = [];
    (r.mon as unknown as { hooks: { onClosed: (c: { status: string }[]) => void } }).hooks.onClosed = (c) => closed.push(...c.map((e) => e.status));
    await r.mon.step();
    const tp = r.ledger.entries[0].takeProfit;
    r.feed.tick = { ...r.feed.tick!, bid: tp + 0.1, ask: tp + 0.4 };
    r.setNow(r.now() + 5_000);
    await r.mon.step();
    assert.deepEqual(closed, ["TP"]);
    assert.equal(r.ledger.stats().tp, 1);
  });

  it("alerts after 10 s without data and announces the recovery; sends no signal while down", async () => {
    const r = rig();
    r.feed.live = false;
    r.feed.downReason = "stream ended (retrying)";
    await r.mon.step();
    r.setNow(r.now() + 11_000);
    await r.mon.step();
    assert.equal(r.outages.length, 1);
    assert.equal(r.outages[0].kind, "error");
    assert.deepEqual(r.sent, []);
    r.feed.live = true;
    r.setNow(r.now() + 4_000);
    await r.mon.step();
    assert.equal(r.outages[1].kind, "recovered");
  });
});

describe("Telegram texts", () => {
  it("the signal message carries direction, entry, SL, TP, R:R, 8-timeframe status and the location", () => {
    const s = buyScenario();
    const st = evaluatePa({ bars: s.bars, nowSec: s.now, bid: s.bid, ask: s.ask });
    const sig = st.signal!;
    for (const lang of ["mn", "en"] as const) {
      const text = signalMessage(sig, st, lang);
      assert.ok(text.includes("BUY"));
      for (const v of [sig.entry, sig.stopLoss, sig.takeProfit]) assert.ok(text.includes(v.toFixed(2)), `${lang} has ${v}`);
      assert.ok(text.includes(`1 : ${sig.rewardToRisk.toFixed(2)}`));
      assert.ok(/W1 UP · D1 UP · H4 UP · H1 UP/.test(text));
      assert.ok(/M15: sweep/.test(text) && /M5: FVG/.test(text) && /M1:/.test(text));
      assert.ok(lang === "mn" ? text.includes("Түлхүүр бүс") && text.includes("Liquidity sweep") && text.includes("Хүчтэй BOS") : text.includes("Key zone") && text.includes("Liquidity sweep") && text.includes("Strong BOS"));
      assert.ok(/UNTESTED/.test(text));
      assert.ok(!/<(?!\/?(b|i)>)/.test(text), "only <b> and <i> tags (Telegram HTML)");
    }
  });

  it("error and recovery texts show the outage length and cut and escape the reason", () => {
    assert.ok(errorMessage(12_400, "a <b> & ".repeat(100), "en").includes("12 s"));
    assert.ok(!errorMessage(1000, "<script>", "en").includes("<script>"));
    assert.ok(recoveredMessage(61_000, "mn").includes("61 s"));
  });
});

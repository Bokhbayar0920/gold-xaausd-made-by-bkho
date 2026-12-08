// Live alerts (lib/live-alerts.ts): one alert per setup lock id, RR >= 2 only, fresh only; the data-source badge
// view; and the /api/signal payload contract (full vs Free preview) for the live engine. Synthetic candles only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateChart } from "../lib/signal/live/engine.ts";
import { SetupLock } from "../lib/signal/live/lock.ts";
import type { LiveSetup, LiveSetupState } from "../lib/signal/live/types.ts";
import { AlertLedger, LIVE_ID_PATTERN, alertableLive, isFreshLive, liveAlertBody, liveTelegramMessage, toLiveAlert } from "../lib/live-alerts.ts";
import { describeDataSource, mt5Source, yahooSource } from "../lib/data-source.ts";
import { toPreview } from "../lib/signal/redact.ts";
import { generateSignal } from "../lib/signal/engine.ts";
import type { FullSignal } from "../lib/market-api.ts";
import { bullishPullback } from "./fixtures/live-fixtures.mts";

const f = bullishPullback();
const buy: LiveSetup = evaluateChart("1H", f.h1, f.h4, f.now, 0.3, f.d1);
const NOW_MS = f.now * 1000;
const state = (...setups: LiveSetup[]): LiveSetupState => ({ spread: 0.3, setups });
const wait = (tf: LiveSetup["tf"]): LiveSetup => ({ ...buy, tf, direction: "WAIT", id: null, setupType: null, entry: null, stopLoss: null, takeProfit: null, rewardToRisk: null, invalidationLevel: null, triggeredAt: null, reasoning: ["ADX 14 below 20: no trend"] });

describe("live alerts: what is alertable", () => {
  it("the fixture is a locked BUY", () => assert.equal(buy.direction, "BUY"));

  it("a locked BUY becomes an alert with R:R >= 2 and its lock id", () => {
    const a = toLiveAlert(buy)!;
    assert.ok(a);
    assert.equal(a.id, buy.id);
    assert.match(a.id, LIVE_ID_PATTERN);
    assert.equal(a.side, "long");
    assert.ok(a.rewardToRisk >= 2);
  });

  it("WAIT, malformed levels and R:R under 2 are never alerts", () => {
    assert.equal(toLiveAlert(wait("1H")), null);
    assert.equal(toLiveAlert({ ...buy, stopLoss: buy.entry! + 1 }), null); // stop on the wrong side
    const wide = { ...buy, takeProfit: buy.entry! + (buy.entry! - buy.stopLoss!) * 1.5 }; // R:R 1.5
    assert.equal(toLiveAlert(wide), null);
  });

  it("only fresh triggers alert: opening the app long after the trigger stays quiet", () => {
    const a = toLiveAlert(buy)!;
    assert.ok(isFreshLive(a, NOW_MS));
    assert.ok(!isFreshLive(a, NOW_MS + 3 * 3600_000));
    assert.equal(alertableLive(state(buy, wait("4H")), NOW_MS).length, 1);
    assert.equal(alertableLive(state(buy), NOW_MS + 3 * 3600_000).length, 0);
    assert.equal(alertableLive(undefined, NOW_MS).length, 0);
  });
});

describe("live alerts: deduplication by setup lock id", () => {
  it("a polled locked setup alerts once, however often it is reported", () => {
    const lock = new SetupLock();
    const ledger = new AlertLedger();
    let sent = 0;
    for (let poll = 0; poll < 120; poll++) {
      // Each poll is a fresh evaluation, drifted a little (a changed spread), as a 1 s dashboard poll would see.
      const drift: LiveSetup = { ...buy, entry: buy.entry! + poll * 0.01, stopLoss: buy.stopLoss! - poll * 0.01 };
      for (const s of lock.apply(state(drift)).setups) {
        const a = toLiveAlert(s);
        if (a && ledger.firstTime(a.id)) sent++;
      }
    }
    assert.equal(sent, 1);
  });

  it("the alert carries the LOCKED levels, not the drifted ones", () => {
    const lock = new SetupLock();
    lock.apply(state(buy));
    const later = lock.apply(state({ ...buy, entry: buy.entry! + 5, takeProfit: buy.takeProfit! + 5 })).setups[0];
    assert.equal(toLiveAlert(later)!.entry, buy.entry);
  });

  it("a different trigger bar is a new id and alerts again; a failed send is retried", () => {
    const ledger = new AlertLedger();
    const next = `${buy.id!.split(":").slice(0, 3).join(":")}:${Number(buy.id!.split(":")[3]) + 3600}`;
    assert.ok(ledger.firstTime(buy.id!));
    assert.ok(!ledger.firstTime(buy.id!));
    assert.ok(ledger.firstTime(next));
    ledger.forget(buy.id!);
    assert.ok(ledger.firstTime(buy.id!));
  });

  it("the ledger is bounded", () => {
    const ledger = new AlertLedger(3);
    ["a", "b", "c", "d"].forEach((id) => ledger.firstTime(id));
    assert.ok(!ledger.has("a") && ledger.has("d"));
  });

  it("the owner-dispatch id check accepts engine ids only", () => {
    assert.ok(LIVE_ID_PATTERN.test("15m:liquidity-sweep:short:1764597600"));
    assert.ok(!LIVE_ID_PATTERN.test("1H:flag:long:1764597600")); // a legacy Strict Trend id
    assert.ok(!LIVE_ID_PATTERN.test("1H:trend-pullback:long:1764597600; drop"));
  });
});

describe("live alerts: messages", () => {
  const a = toLiveAlert(buy)!;
  it("push body names side, chart and the three levels", () => {
    const body = liveAlertBody(a);
    assert.match(body, /^\[BUY\] 1H Entry: /);
    assert.match(body, /SL: .* \| TP: .* \(R:R \d\.\d\)/);
  });
  it("telegram text is HTML-safe, shows the Setup Score and invalidation, in both languages", () => {
    for (const lang of ["en", "mn"] as const) {
      const m = liveTelegramMessage(a, lang);
      assert.ok(m.includes(`${a.confidence}/100`));
      assert.ok(m.includes("<code>"));
      assert.ok(!/<(?!\/?(b|i|code)>)/.test(m), "only b, i and code tags");
    }
  });
});

describe("dashboard badge view", () => {
  it("live MT5 spot is the green LIVE state with symbol, spread and tick age", () => {
    const v = describeDataSource(mt5Source({ symbol: "XAUUSD", spread: 0.31, tickTime: new Date(Date.now() - 400).toISOString() }));
    assert.deepEqual([v.tone, v.label, v.symbol, v.spread, v.stale], ["live", "LIVE MT5 SPOT", "XAUUSD", 0.31, false]);
    assert.ok(v.tickAgeMs !== null && v.tickAgeMs >= 400);
  });
  it("an old MT5 tick is flagged stale but still MT5", () => {
    const v = describeDataSource(mt5Source({ symbol: "XAUUSD", spread: 0.3, tickTime: new Date(Date.now() - 60_000).toISOString() }));
    assert.equal(v.tone, "live");
    assert.equal(v.stale, true);
  });
  it("the Yahoo GC=F backup is never labelled live", () => {
    const v = describeDataSource(yahooSource({ asOf: new Date(Date.now() - 600_000).toISOString() }));
    assert.deepEqual([v.tone, v.label, v.spread, v.stale], ["fallback", "YAHOO GC=F (FUTURES FALLBACK)", null, false]);
  });
});

describe("/api/signal payload contract for the live engine", () => {
  const T = new Date("2026-12-01T15:07:00Z");
  const engine = generateSignal({
    mode: "day", hourly: f.h1.slice(-168), daily: f.h1.slice(-260), macro: { indicators: {}, errors: {} } as never, now: T, shift: 0, candlesAsOf: T.toISOString(),
  });
  const full = { ...engine, setups: { status: "wait", setup: null, active: [], pending: [], closed: [], gates: [], spread: 0.3 }, dataSource: mt5Source({ symbol: "XAUUSD", spread: 0.3 }), live: state(buy, wait("4H")) } as unknown as FullSignal;

  it("Premium gets levels, lock data, R:R, invalidation and reasoning", () => {
    const s = full.live!.setups[0];
    for (const k of ["entry", "stopLoss", "takeProfit", "rewardToRisk", "invalidationLevel", "mtfAlignment", "reasoning", "setupType", "confidence", "id"] as const) assert.notEqual(s[k], undefined, k);
    assert.equal(full.dataSource.provider, "mt5");
  });

  it("Free gets the call and score but no price level, and WAIT keeps its reason", () => {
    const p = toPreview(full);
    const [b, w] = p.live!.setups as Array<Record<string, unknown>>;
    for (const k of ["entry", "stopLoss", "takeProfit", "rewardToRisk", "invalidationLevel", "keyLevels"]) assert.ok(!(k in b), `${k} leaked`);
    assert.equal(b.direction, "BUY");
    assert.equal(b.reasoning, undefined, "a trade's reasons quote prices: withheld");
    assert.deepEqual(w.reasoning, ["ADX 14 below 20: no trend"]);
    assert.ok(!JSON.stringify(p.live).includes(String(buy.entry)));
    assert.equal(p.dataSource.provider, "mt5");
  });
});

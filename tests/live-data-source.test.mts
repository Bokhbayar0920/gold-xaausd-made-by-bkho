// dataSource tagging and timeframe aliases, plus /api/quote and /api/candles against a fake bridge and a
// fake Yahoo (global fetch replaced; no network). Env is set before the routes load (module-level reads).
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { mt5Source, parseTimeframe, yahooSource } from "../lib/data-source.ts";

process.env.MT5_BRIDGE_URL = "https://bridge.example.test";
process.env.MT5_BRIDGE_SECRET = "test-secret-0123456789abcdef";

const realFetch = globalThis.fetch;
let bridgeUp = true;
let bridgeCalls = 0;
const tickAt = new Date(Date.now() - 250).toISOString();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function yahooChart(intervalSec: number) {
  const now = Math.floor(Date.now() / 1000);
  const n = 60;
  const timestamp = Array.from({ length: n }, (_, k) => Math.floor((now - (n - k) * intervalSec) / intervalSec) * intervalSec);
  const close = timestamp.map((_, k) => 4010 + k * 0.1);
  return {
    chart: {
      result: [
        {
          meta: { symbol: "GC=F", shortName: "Gold Feb 27", regularMarketPrice: close[n - 1], regularMarketTime: now - 600, chartPreviousClose: 4000 },
          timestamp,
          indicators: { quote: [{ open: close, high: close.map((c) => c + 1), low: close.map((c) => c - 1), close }] },
        },
      ],
      error: null,
    },
  };
}

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://bridge.example.test")) {
    bridgeCalls++;
    if (!bridgeUp) return json({ detail: { code: "TERMINAL_UNAVAILABLE", message: "down (test)" } }, 503);
    if (url.includes("/api/tick")) return json({ symbol: "XAUUSD", bid: 4001.1, ask: 4001.35, digits: 2, time: tickAt, quiet_seconds: 0 });
    if (url.includes("/api/candles")) {
      const now = Math.floor(Date.now() / 1000 / 3600) * 3600;
      return json({ candles: Array.from({ length: 50 }, (_, k) => ({ time: now - (50 - k) * 3600, open: 4000, high: 4002, low: 3999, close: 4001 })) });
    }
  }
  if (url.includes("finance.yahoo.com")) {
    const m = /interval=(\d+)([mhd])/.exec(url);
    const sec = m ? Number(m[1]) * { m: 60, h: 3600, d: 86400 }[m[2] as "m" | "h" | "d"] : 300;
    return json(yahooChart(sec));
  }
  return json({ error: `unexpected ${url}` }, 404);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

describe("dataSource helpers", () => {
  it("MT5 is live spot; Yahoo GC=F is the delayed futures fallback", () => {
    const now = new Date("2026-12-08T12:00:01.000Z");
    assert.deepEqual(mt5Source({ symbol: "XAUUSD", spread: 0.25, tickTime: "2026-12-08T12:00:00.900Z", now }), {
      provider: "mt5", instrumentType: "spot", symbol: "XAUUSD", spread: 0.25, tickAgeMs: 100, isDelayed: false, updatedAt: now.toISOString(),
    });
    assert.deepEqual(yahooSource({ asOf: "2026-12-08T11:50:01.000Z", now }), {
      provider: "yahoo", instrumentType: "futures_fallback", symbol: "GC=F", spread: null, tickAgeMs: 600_000, isDelayed: true, updatedAt: now.toISOString(),
    });
    assert.equal(mt5Source({ symbol: "XAUUSD", tickTime: null, spread: NaN }).tickAgeMs, null);
    assert.equal(mt5Source({ symbol: "XAUUSD", tickTime: null, spread: NaN }).spread, null);
  });

  it("parses every spelling of the eight timeframes", () => {
    const cases: Record<string, string> = {
      "1m": "1m", M1: "1m", "1M": "1m", "5m": "5m", M5: "5m", "15m": "15m", m15: "15m", "30m": "30m", M30: "30m",
      "1h": "1H", "1H": "1H", H1: "1H", "4h": "4H", "4H": "4H", H4: "4H", "1d": "1D", "1D": "1D", D1: "1D", "1w": "1W", "1W": "1W", W1: "1W",
    };
    for (const [input, tf] of Object.entries(cases)) assert.equal(parseTimeframe(input), tf, input);
    for (const bad of ["2h", "", "1y", null, undefined]) assert.equal(parseTimeframe(bad), null);
  });
});

describe("routes tag their data source", () => {
  it("/api/quote: live MT5 tick, tagged spot and not delayed; shared within 100 ms", async () => {
    const { GET } = await import("../app/api/quote/route.ts");
    const before = bridgeCalls;
    const [a, b] = await Promise.all([GET(), GET()]);
    const body = await a.json();
    await b.json();
    assert.equal(a.status, 200);
    assert.equal(body.bid, 4001.1);
    assert.equal(body.dataSource.provider, "mt5");
    assert.equal(body.dataSource.instrumentType, "spot");
    assert.equal(body.dataSource.isDelayed, false);
    assert.equal(body.dataSource.spread, 0.25);
    assert.ok(body.dataSource.tickAgeMs >= 250);
    assert.equal(bridgeCalls - before, 1, "two concurrent requests share one bridge read");
  });

  it("/api/candles?tf=1h on MT5: alias accepted, tagged spot", async () => {
    const { GET } = await import("../app/api/candles/route.ts");
    const res = await GET(new Request("http://app.test/api/candles?tf=1h"));
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.interval, "1H");
    assert.equal(body.dataSource.provider, "mt5");
    assert.equal(body.dataSource.instrumentType, "spot");
    assert.equal(body.dataSource.isDelayed, false);
    assert.equal(body.dataSource.symbol, "XAUUSD");
  });

  it("/api/candles?tf=M5 with the bridge down: Yahoo GC=F, tagged futures_fallback and delayed", async () => {
    bridgeUp = false;
    const { GET } = await import("../app/api/candles/route.ts");
    const res = await GET(new Request("http://app.test/api/candles?tf=M5"));
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.interval, "5m");
    assert.equal(body.dataSource.provider, "yahoo");
    assert.equal(body.dataSource.instrumentType, "futures_fallback");
    assert.equal(body.dataSource.isDelayed, true);
    assert.equal(body.dataSource.symbol, "GC=F");
    assert.equal(body.dataSource.spread, null);
  });

  it("/api/candles rejects an unknown timeframe", async () => {
    const { GET } = await import("../app/api/candles/route.ts");
    assert.equal((await GET(new Request("http://app.test/api/candles?tf=2h"))).status, 400);
  });
});

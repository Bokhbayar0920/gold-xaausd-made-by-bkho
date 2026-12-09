// The R003 monitor process end to end with fakes: a fake bridge (history + SSE stream) and a fake Telegram.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PA_TFS } from "../lib/signal/v2/pa/params.ts";
import { loadLedger, runMonitor } from "../pa_monitor/runner.mts";
import { createTelegram, type TelegramSender } from "../pa_monitor/telegram.mts";
import { buyScenario } from "./fixtures/pa-fixtures.mts";

function fakeBridge(s = buyScenario(), opts: { failHistory?: boolean } = {}) {
  const enc = new TextEncoder();
  const calls: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push(url);
    assert.ok(new Headers(init?.headers).get("authorization")?.startsWith("Bearer "), "every bridge call carries the token");
    assert.ok(!init?.method || init.method === "GET", "the monitor only reads");
    const u = new URL(url);
    if (u.pathname === "/api/candles") {
      if (opts.failHistory) return new Response('{"detail":{"message":"down"}}', { status: 503 });
      const tf = u.searchParams.get("tf") as (typeof PA_TFS)[number];
      return new Response(JSON.stringify({ candles: s.bars[tf] }), { status: 200 });
    }
    if (u.pathname === "/api/stream") {
      return new Response(
        new ReadableStream({
          start(c) {
            const beat = () => c.enqueue(enc.encode(`event: tick\ndata: ${JSON.stringify({ symbol: "XAUUSD", bid: s.bid, ask: s.ask, time: null, quiet_seconds: 0 })}\n\n`));
            beat();
            const t = setInterval(beat, 20);
            init?.signal?.addEventListener("abort", () => (clearInterval(t), c.close()), { once: true });
          },
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  return { s, fetchFn, calls };
}

const fakeTelegram = (ok = true) => {
  const sent: string[] = [];
  const t: TelegramSender = { configured: true, send: async (text) => (sent.push(text), ok ? { ok: true } : { ok: false, reason: "boom" }) };
  return { t, sent };
};

async function session(dir: string, bridge = fakeBridge(), tg = fakeTelegram(), ms = 400) {
  const ctl = new AbortController();
  const logs: string[] = [];
  const p = runMonitor({
    feed: { baseUrl: "http://bridge", token: "x".repeat(20), fetchFn: bridge.fetchFn, sleep: () => new Promise<void>((r) => setTimeout(r, 5)), nowMs: () => bridge.s.now * 1000 },
    ledgerPath: join(dir, "ledger.json"),
    telegram: tg.t,
    lang: "en",
    log: (l) => logs.push(l),
    nowMs: () => bridge.s.now * 1000,
    intervalMs: 5,
    signal: ctl.signal,
    symbol: "XAUUSD",
  });
  await new Promise((r) => setTimeout(r, ms));
  ctl.abort();
  await p;
  return { logs, tg, bridge };
}

describe("R003 monitor process", () => {
  it("sends the signal to Telegram exactly once, keeps it in the Forward Ledger, and a restart sends nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pa-"));
    try {
      const a = await session(dir);
      assert.equal(a.tg.sent.length, 1, a.logs.join("\n"));
      assert.match(a.tg.sent[0], /BUY/);
      assert.ok(existsSync(join(dir, "ledger.json")));
      const led = loadLedger(join(dir, "ledger.json"));
      assert.equal(led.entries.length, 1);
      assert.equal(led.entries[0].id, "pa:M15:buy:1699999200");
      assert.equal(led.entries[0].status, "OPEN");
      const b = await session(dir);
      assert.equal(b.tg.sent.length, 0, "the restart found the id in the ledger: no second message");
      assert.equal(loadLedger(join(dir, "ledger.json")).entries.length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("only reads from the bridge (GET history and the stream) and logs no secret", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pa-"));
    try {
      const r = await session(dir);
      assert.ok(r.bridge.calls.some((u) => u.endsWith("/api/stream")));
      assert.equal(r.bridge.calls.filter((u) => u.includes("/api/candles")).length >= PA_TFS.length, true);
      assert.ok(!r.logs.join("\n").includes("x".repeat(20)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a Telegram failure is logged, not fatal; the signal stays in the ledger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pa-"));
    try {
      const r = await session(dir, fakeBridge(), fakeTelegram(false));
      assert.ok(r.logs.some((l) => /NOT sent \(boom\)/.test(l)));
      assert.equal(loadLedger(join(dir, "ledger.json")).entries.length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a corrupt ledger stops the monitor instead of forgetting what was sent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pa-"));
    try {
      writeFileSync(join(dir, "ledger.json"), "{not json", "utf8");
      const ctl = new AbortController();
      await assert.rejects(() => runMonitor({ feed: { baseUrl: "http://bridge", token: "x".repeat(20), fetchFn: fakeBridge().fetchFn }, ledgerPath: join(dir, "ledger.json"), telegram: fakeTelegram().t, log: () => {}, signal: ctl.signal }), /JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("when the bridge is down the monitor stays quiet about signals and keeps retrying", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pa-"));
    try {
      const r = await session(dir, fakeBridge(buyScenario(), { failHistory: true }));
      assert.equal(r.tg.sent.length, 0);
      assert.ok(r.logs.some((l) => /feed down/.test(l)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Telegram sender", () => {
  it("rejects a malformed token or chat id without calling the network, and never leaks the token", async () => {
    let called = false;
    const bad = createTelegram("nope", "12", (async () => ((called = true), new Response("{}"))) as unknown as typeof fetch);
    assert.equal(bad.configured, false);
    assert.equal((await bad.send("x")).ok, false);
    assert.equal(called, false);
    const token = "123456:" + "A".repeat(35);
    const ok = createTelegram(token, "-100123", (async (url: string, init: RequestInit) => {
      assert.ok(String(url).includes(token), "the token is in the URL only");
      assert.ok(!String(init.body).includes(token));
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch);
    const res = await ok.send("hello");
    assert.equal(res.ok, false);
    assert.ok(!JSON.stringify(res).includes(token));
  });
});

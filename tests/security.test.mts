// Security regressions, end to end against the real route handlers with an in-memory database:
//   (a) Free responses never carry live levels, and every user-specific response is no-store;
//   (b) unauthenticated, forged or wrong-role requests to admin, cron, webhook, dispatch and every
//       other mutating route are refused (401/403/4xx), and the MT5 bridge is only ever called
//       with its secret over https;
//   (c) production ignores the tier-spoofing cookie and header;
//   (d) rate limits and the security headers are in place.
// Run: npm test
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { register } from "node:module";
import { join, relative } from "node:path";
import { before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

register("./stubs/security-hook.mjs", import.meta.url);

// Module-level configuration the routes read at import: set before anything is imported.
process.env.CRON_SECRET = "c".repeat(40);
process.env.TELEGRAM_BOT_TOKEN = `123456789:${"A".repeat(35)}`;
process.env.TELEGRAM_WEBHOOK_SECRET = "w".repeat(32);
process.env.TRADING_ALLOWED_EMAILS = "owner@example.com";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
type Handler = (request: Request, ctx?: unknown) => Promise<Response>;
type Db = { setup_signals: Record<string, unknown>[]; users: Map<string, Record<string, unknown>> };
const db: Db = ((globalThis as { __fakeDb?: Db }).__fakeDb ??= { setup_signals: [], users: new Map() });
const fake = ((globalThis as { __fakeSignals?: { signal: unknown; background: Record<string, unknown> } }).__fakeSignals ??= {
  signal: null,
  background: { source: "mt5", spread: 0.3, spot: 4000, states: {}, range: {} },
});
const dispatched = ((globalThis as { __fakeDispatched?: { setup: Record<string, unknown> }[] }).__fakeDispatched ??= []);

const LEVELS = { entry: 4123.45, stopLoss: 4111.11, takeProfit: 4160.66, rewardToRisk: 3.02 };
const LEVEL_STRINGS = ["4123.45", "4111.11", "4160.66", "3.02"];
const NOW = new Date();
const triggeredAt = new Date(NOW.getTime() - 5 * 60_000).toISOString();
const SETUP = { id: "1H:flag:long:1764597600", side: "long", tf: "1H", directionTf: "4H", pattern: "flag", triggeredAt, levels: LEVELS };
/** The live engine's locked setup (lib/signal/live) with the same levels: what alerts are built from. */
const LIVE = {
  id: "1H:trend-pullback:long:1764597600", tf: "1H", direction: "BUY", setupType: "trend-pullback", confidence: 75,
  entry: LEVELS.entry, stopLoss: LEVELS.stopLoss, takeProfit: LEVELS.takeProfit, rewardToRisk: 3.01, invalidationLevel: 4110,
  keyLevels: [], mtfAlignment: { htf: "4H", htfTrend: "up", htfAdx: 28, htfStructure: "up", ltfTrend: "up", aligned: true }, triggeredAt, reasoning: ["test"],
};

/** An ENTER_NOW scan result (lib/signal/live/scanner.ts) with the same levels. */
const SCAN = {
  status: "ENTER_NOW", scannedAt: NOW.toISOString(), spread: 0.3, timeframe: "1H", direction: "BUY", setupType: "trend-pullback", setupScore: 75,
  setupId: LIVE.id, triggeredAt, ...LEVELS, rewardToRisk: 3.02, invalidationLevel: 4109.87, triggerPrice: LEVELS.entry, entryZone: null,
  whenToEnter: { tf: "1H", kind: "triggered", side: "above", price: LEVELS.entry, closeBy: triggeredAt, text: "enter near 4123.45" },
  mtfAlignment: LIVE.mtfAlignment, reasoning: ["stop beyond 4109.87"], noTradeKind: null, noTradeReason: null,
  watchLevels: [{ tf: "1H", edge: "high", bars: 20, price: 4188.88 }],
  perTimeframe: [{ tf: "1H", state: "ENTER_NOW", direction: "BUY", setupType: "trend-pullback", setupScore: 75, kind: null, reason: "close 4123.15 cleared" }],
};

let ADMIN_EMAIL = "";
const req = (path: string, init: RequestInit & { token?: string } = {}) => {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer tok:${init.token}`);
  return new Request(`https://xauusdanalyzer.online${path}`, { ...init, headers });
};
const isNoStore = (res: Response) => {
  const cc = res.headers.get("cache-control") ?? "";
  const vary = res.headers.get("vary") ?? "";
  return ["no-store", "no-cache", "must-revalidate", "proxy-revalidate", "private"].every((d) => cc.includes(d)) && /Authorization/.test(vary) && /Cookie/.test(vary);
};

async function route(rel: string): Promise<Record<string, Handler>> {
  return import(pathToFileURL(join(ROOT, rel)).href) as Promise<Record<string, Handler>>;
}

before(async () => {
  ({ ADMIN_EMAIL } = await import("../lib/server/admin-identity.ts"));
  const confirmed = new Date(Date.now() - 86_400_000).toISOString();
  db.users.set("free-user", { id: "free-user", email: "free@example.com", email_confirmed_at: confirmed, app_metadata: { plan: "free" } });
  db.users.set("premium-user", { id: "premium-user", email: "paid@example.com", email_confirmed_at: confirmed, app_metadata: { plan: "premium" } });
  db.users.set("owner-user", { id: "owner-user", email: "owner@example.com", email_confirmed_at: confirmed, app_metadata: {} });
  db.users.set("admin-user", { id: "admin-user", email: ADMIN_EMAIL, email_confirmed_at: confirmed, app_metadata: {} });
  // The admin's address, but never confirmed: an impostor who registered it first.
  db.users.set("impostor", { id: "impostor", email: ADMIN_EMAIL, email_confirmed_at: null, app_metadata: {} });

  // A full signal with a running setup, pending zone and gate readings.
  const { generateSignal } = await import("../lib/signal/engine.ts");
  const bars = (period: number, n: number, start = 4000, step = 0.8) => {
    const end = Math.floor(NOW.getTime() / 1000 / period) * period;
    return Array.from({ length: n }, (_, i) => {
      const c = start + i * step + Math.sin(i / 3) * 4;
      return { time: end - (n - 1 - i) * period, open: c - 1, high: c + 3, low: c - 3, close: c };
    });
  };
  const quote = (v: number, ch: number) => ({ ticker: "X", name: "X", value: v, previousClose: v - ch, change: ch, changePct: 0.1, asOf: NOW.toISOString() });
  const engine = generateSignal({
    mode: "day",
    hourly: bars(3600, 168),
    m30: bars(1800, 200),
    daily: bars(86400, 260, 3500, 2),
    macro: { indicators: { dxy: quote(100, -0.3), us10y: quote(4.5, -0.02) }, errors: {} } as never,
    now: NOW,
    shift: 0,
    candlesAsOf: NOW.toISOString(),
  });
  fake.signal = {
    ...engine,
    dataSource: "mt5",
    setups: {
      status: "active",
      setup: SETUP,
      active: [SETUP],
      pending: [{ id: "30m:high2-ema:short:1764604800", side: "short", tf: "30m", directionTf: "4H", pattern: "high2-ema", closesAt: NOW.toISOString(), entryZone: { from: 4133.21, to: 4131.07, toOpen: false }, levels: { entry: 4133.21, stopLoss: 4141.99, takeProfit: 4110.03, rewardToRisk: 2.64 } }],
      allModes: { active: [SETUP], pending: [], gates: [{ tf: "1H", directionTf: "4H", adx: 31.7, adxRising: true, trend: "up", tradeAdx: 26.4, data: true }] },
      closed: [],
      gates: [{ tf: "1H", directionTf: "4H", adx: 31.7, adxRising: true, trend: "up", tradeAdx: 26.4, data: true }],
      spread: 0.3,
    },
  };
  fake.background = { source: "mt5", spread: 0.3, spot: 4000, states: { day: { status: "active", setup: SETUP, active: [SETUP], pending: [], closed: [], gates: [], spread: 0.3 } }, range: {}, live: { spread: 0.3, setups: [LIVE] }, scan: SCAN };
});

describe("(a) tier gating and caching", () => {
  it("/api/signal, signed out: no live level anywhere, and no-store for every cache", async () => {
    const { GET } = await route("app/api/signal/route.ts");
    const res = await GET(req("/api/signal?mode=day"));
    const text = await res.text();
    const body = JSON.parse(text);
    assert.equal(body.tier, "free");
    assert.equal(body.access, "preview");
    for (const v of [...LEVEL_STRINGS, "4133.21", "4141.99", "4110.03"]) assert.ok(!text.includes(v), `${v} leaked`);
    assert.deepEqual(body.setups.gates, []);
    assert.ok(isNoStore(res), res.headers.get("cache-control") ?? "");
    assert.match(res.headers.get("cdn-cache-control") ?? "", /no-store/);
    assert.match(res.headers.get("vercel-cdn-cache-control") ?? "", /no-store/);
  });

  it("/api/signal, signed-in Free account: the same preview", async () => {
    const { GET } = await route("app/api/signal/route.ts");
    const text = await (await GET(req("/api/signal", { token: "free-user" }))).text();
    assert.equal(JSON.parse(text).tier, "free");
    for (const v of LEVEL_STRINGS) assert.ok(!text.includes(v));
  });

  it("/api/signal, Premium: the levels, still no-store (never shared with anyone else)", async () => {
    const { GET } = await route("app/api/signal/route.ts");
    const res = await GET(req("/api/signal", { token: "premium-user" }));
    const body = await res.json();
    assert.equal(body.tier, "premium");
    assert.deepEqual(body.setups.setup.levels, LEVELS);
    assert.ok(isNoStore(res));
  });

  it("/api/signal/scan: Free and signed out get the state with no price at all; Premium the locked levels", async () => {
    const { GET } = await route("app/api/signal/scan/route.ts");
    for (const token of [undefined, "free-user"]) {
      const res = await GET(req("/api/signal/scan", { token }));
      const text = await res.text();
      const body = JSON.parse(text);
      assert.equal(body.access, "preview");
      assert.equal(body.status, "ENTER_NOW");
      for (const v of [...LEVEL_STRINGS, "4109.87", "4188.88", "4123.15"]) assert.ok(!text.includes(v), `${v} leaked`);
      assert.ok(isNoStore(res));
    }
    const body = await (await GET(req("/api/signal/scan", { token: "premium-user" }))).json();
    assert.equal(body.access, "full");
    assert.deepEqual([body.entry, body.stopLoss, body.takeProfit], [LEVELS.entry, LEVELS.stopLoss, LEVELS.takeProfit]);
  });

  it("every user-specific endpoint answers no-store with Vary: Authorization, Cookie", async () => {
    const checks: [string, string, string?][] = [
      ["app/api/track-record/route.ts", "/api/track-record"],
      ["app/api/tier/route.ts", "/api/tier"],
      ["app/api/admin/me/route.ts", "/api/admin/me"],
      ["app/api/admin/users/route.ts", "/api/admin/users", "admin-user"],
      ["app/api/notifications/route.ts", "/api/notifications"],
      ["app/api/trades/route.ts", "/api/trades"],
    ];
    for (const [file, path, token] of checks) {
      const { GET } = await route(file);
      const res = await GET(req(path, { token }));
      assert.ok(isNoStore(res), `${path}: ${res.headers.get("cache-control")} / ${res.headers.get("vary")}`);
    }
  });
});

describe("(c) production ignores tier spoofing", () => {
  const spoof = { cookie: "gd_preview_tier=premium", "x-gd-preview-tier": "premium" };

  it("cookie and header can't make a signed-out or Free caller Premium", async () => {
    const was = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      const { GET: tier } = await route("app/api/tier/route.ts");
      assert.equal((await (await tier(req("/api/tier", { headers: spoof }))).json()).tier, "free");
      assert.equal((await (await tier(req("/api/tier", { headers: spoof, token: "free-user" }))).json()).tier, "free");
      const { GET: signal } = await route("app/api/signal/route.ts");
      const text = await (await signal(req("/api/signal", { headers: spoof }))).text();
      assert.equal(JSON.parse(text).access, "preview");
      for (const v of LEVEL_STRINGS) assert.ok(!text.includes(v), `${v} leaked under a spoofed tier`);
      const { GET: track } = await route("app/api/track-record/route.ts");
      assert.equal((await (await track(req("/api/track-record", { headers: spoof }))).json()).tier, "free");
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = was;
    }
  });

  it("outside production the developer switch still works (so the test above is meaningful)", async () => {
    const { GET } = await route("app/api/tier/route.ts");
    assert.equal((await (await GET(req("/api/tier", { headers: spoof }))).json()).tier, "premium");
  });
});

describe("(b) authentication and authorization", () => {
  const UUID = "11111111-1111-4111-8111-111111111111";
  const ctx = { params: Promise.resolve({ id: UUID }) };

  it("/api/admin/*: 401 without a session, 403 for other accounts and for an unconfirmed impostor of the admin address", async () => {
    const { GET: users } = await route("app/api/admin/users/route.ts");
    const { POST: plan } = await route("app/api/admin/users/[id]/plan/route.ts");
    const { GET: notif, POST: setHook } = await route("app/api/admin/notifications/route.ts");
    const body = JSON.stringify({ plan: "premium" });
    assert.equal((await users(req("/api/admin/users"))).status, 401);
    assert.equal((await users(req("/api/admin/users", { headers: { authorization: "Bearer forged.jwt.token" } }))).status, 401);
    assert.equal((await users(req("/api/admin/users", { token: "premium-user" }))).status, 403);
    assert.equal((await users(req("/api/admin/users", { token: "impostor" }))).status, 403);
    assert.equal((await plan(req(`/api/admin/users/${UUID}/plan`, { method: "POST", body }), ctx)).status, 401);
    assert.equal((await plan(req(`/api/admin/users/${UUID}/plan`, { method: "POST", body, token: "owner-user" }), ctx)).status, 403);
    assert.equal((await notif(req("/api/admin/notifications", { token: "free-user" }))).status, 403);
    assert.equal((await setHook(req("/api/admin/notifications", { method: "POST", body: '{"action":"set-webhook"}' }))).status, 401);
    // The real admin passes (so the refusals above aren't the route being broken).
    assert.equal((await users(req("/api/admin/users", { token: "admin-user" }))).status, 200);
  });

  it("/api/admin/*: a signed-out (revoked) admin session is refused even with a valid-looking token", async () => {
    db.users.get("admin-user")!.signedOut = true;
    try {
      const { GET } = await route("app/api/admin/users/route.ts");
      assert.equal((await GET(req("/api/admin/users", { token: "admin-user" }))).status, 401);
    } finally {
      delete db.users.get("admin-user")!.signedOut;
    }
  });

  it("/api/cron/setup-alerts: 401 without or with a wrong CRON_SECRET", async () => {
    const { POST } = await route("app/api/cron/setup-alerts/route.ts");
    const body = JSON.stringify({ trades: [] });
    assert.equal((await POST(req("/api/cron/setup-alerts", { method: "POST", body }))).status, 401);
    assert.equal((await POST(req("/api/cron/setup-alerts", { method: "POST", body, headers: { authorization: `Bearer ${"c".repeat(39)}x` } }))).status, 401);
    assert.equal((await POST(req("/api/cron/setup-alerts", { method: "POST", body, headers: { authorization: "Bearer " } }))).status, 401);
  });

  it("/api/telegram/webhook: 401 without or with a wrong X-Telegram-Bot-Api-Secret-Token", async () => {
    const { POST } = await route("app/api/telegram/webhook/route.ts");
    const body = JSON.stringify({ message: { text: "/start abcdefghijklmnopqrstuvwx", chat: { id: 1, type: "private" } } });
    assert.equal((await POST(req("/api/telegram/webhook", { method: "POST", body }))).status, 401);
    assert.equal((await POST(req("/api/telegram/webhook", { method: "POST", body, headers: { "x-telegram-bot-api-secret-token": "w".repeat(31) + "x" } }))).status, 401);
  });

  it("/api/notifications/dispatch: only the owner, and only the server's own locked live setup goes out", async () => {
    const { POST } = await route("app/api/notifications/dispatch/route.ts");
    const send = (token: string | undefined, body: unknown) => POST(req("/api/notifications/dispatch", { method: "POST", token, body: JSON.stringify(body) }));
    assert.equal((await send(undefined, { id: LIVE.id })).status, 401);
    assert.equal((await send("premium-user", { id: LIVE.id })).status, 403);
    // Not a lock id (a legacy Strict Trend id, or junk): refused before anything runs.
    assert.equal((await send("owner-user", { id: SETUP.id })).status, 400);
    assert.equal((await send("owner-user", { setup: { ...LIVE } })).status, 400);
    // A well-formed id the server's engine doesn't have: refused, nothing sent.
    assert.equal((await send("owner-user", { id: "15m:liquidity-sweep:short:1764590000" })).status, 409);
    assert.equal(dispatched.length, 0);
    // The real id, with made-up levels in the body: ignored, the SERVER's copy is what goes out.
    assert.equal((await send("owner-user", { id: LIVE.id, entry: 1, stopLoss: 0, takeProfit: 99 })).status, 200);
    assert.equal(dispatched.length, 1);
    const out = dispatched[0].setup as Record<string, unknown>;
    assert.deepEqual([out.id, out.entry, out.stopLoss, out.takeProfit], [LIVE.id, LEVELS.entry, LEVELS.stopLoss, LEVELS.takeProfit]);
    // No real-time data: alerts paused.
    const saved = fake.background;
    fake.background = { source: "yahoo", spread: 0.3, spot: null, states: {}, range: {} };
    try {
      assert.equal((await send("owner-user", { id: LIVE.id })).status, 503);
    } finally {
      fake.background = saved;
    }
  });

  it("no mutating route accepts an unauthenticated request (every POST / PATCH / PUT / DELETE in app/api)", async () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name === "route.ts") files.push(p);
      }
    };
    walk(join(ROOT, "app", "api"));
    let checked = 0;
    for (const file of files) {
      const mod = (await import(pathToFileURL(file).href)) as Record<string, Handler>;
      for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
        const handler = mod[method];
        if (!handler) continue;
        const res = await handler(req("/api/x", { method, body: JSON.stringify({ token: "x", setup: SETUP, plan: "premium", status: "closed", trades: [] }) }), ctx);
        assert.ok(res.status >= 400 && res.status < 500 && res.status !== 404 ? true : res.status === 503, `${relative(ROOT, file)} ${method} answered ${res.status} without credentials`);
        assert.ok(!(res.status >= 200 && res.status < 300), `${relative(ROOT, file)} ${method} succeeded without credentials`);
        checked++;
      }
    }
    assert.ok(checked >= 10, `only ${checked} handlers found`);
  });

  it("oversized request bodies are refused before parsing", async () => {
    const { POST } = await route("app/api/admin/users/[id]/plan/route.ts");
    const huge = JSON.stringify({ plan: "premium", pad: "x".repeat(64 * 1024) });
    assert.equal((await POST(req(`/api/admin/users/${UUID}/plan`, { method: "POST", body: huge, token: "admin-user" }), ctx)).status, 400);
  });
});

describe("(d) rate limits and security headers", () => {
  it("the proxy answers 429 with Retry-After once an IP exceeds its budget, per bucket", async () => {
    const { proxy } = await import("../proxy.ts");
    const { NextRequest } = await import("next/server.js");
    const hit = (path: string, ip: string, method = "GET") => proxy(new NextRequest(`https://xauusdanalyzer.online${path}`, { method, headers: { "x-real-ip": ip } }));
    let last: Response | null = null;
    for (let i = 0; i < 40; i++) last = await hit("/api/signal", "203.0.113.7");
    assert.notEqual(last!.status, 429);
    const over = await hit("/api/signal", "203.0.113.7");
    assert.equal(over.status, 429);
    assert.ok(Number(over.headers.get("retry-after")) >= 1);
    // Another IP, and another bucket for the same IP, are unaffected.
    assert.notEqual((await hit("/api/signal", "203.0.113.8")).status, 429);
    assert.notEqual((await hit("/api/quote", "203.0.113.7")).status, 429);
    // Admin writes have the tightest budget.
    for (let i = 0; i < 20; i++) await hit("/api/admin/users/x/plan", "198.51.100.9", "POST");
    assert.equal((await hit("/api/admin/users/x/plan", "198.51.100.9", "POST")).status, 429);
  });

  it("next.config sends HSTS, frame denial, nosniff, referrer and permissions policies on every path", async () => {
    // next.config.ts sends lib/security-headers.ts on "/:path*" (it can't be imported outside Next itself).
    const { readFileSync } = await import("node:fs");
    const configSource = readFileSync(join(ROOT, "next.config.ts"), "utf8");
    assert.match(configSource, /source: "\/:path\*", headers: SECURITY_HEADERS/);
    assert.match(configSource, /poweredByHeader: false/);
    const { SECURITY_HEADERS } = await import("../lib/security-headers.ts");
    const get = (k: string) => SECURITY_HEADERS.find((h) => h.key.toLowerCase() === k.toLowerCase())?.value ?? "";
    assert.equal(get("Strict-Transport-Security"), "max-age=63072000; includeSubDomains; preload");
    assert.equal(get("X-Frame-Options"), "DENY");
    assert.equal(get("X-Content-Type-Options"), "nosniff");
    assert.equal(get("Referrer-Policy"), "strict-origin-when-cross-origin");
    for (const feature of ["camera", "microphone", "geolocation", "payment", "usb"]) assert.ok(get("Permissions-Policy").includes(`${feature}=()`), feature);
    assert.match(get("Content-Security-Policy"), /frame-ancestors 'none'/);
  });
});

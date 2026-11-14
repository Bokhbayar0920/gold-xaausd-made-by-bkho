// The MT5 bridge client (lib/server/mt5.ts): the shared secret goes only in the Authorization
// header, MT5_BRIDGE_SECRET (or the older MT5_BRIDGE_TOKEN) is used, and a remote bridge must be
// https (a plain-http address would send the secret in clear text, so it counts as not set up).
// The bridge itself (mt5_bridge/main.py) compares the header in constant time (hmac.compare_digest).
// Run: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const SECRET = "s3cret-bridge-token-0123456789";

/** A fresh copy of lib/server/mt5.ts with these env values (the module reads them at import). */
async function loadMt5(env: Record<string, string | undefined>) {
  for (const k of ["MT5_BRIDGE_URL", "MT5_BRIDGE_SECRET", "MT5_BRIDGE_TOKEN"]) delete process.env[k];
  Object.assign(process.env, env);
  return import(`../lib/server/mt5.ts?case=${Math.random()}`) as Promise<typeof import("../lib/server/mt5.ts")>;
}

describe("MT5 bridge client authentication", () => {
  it("sends Authorization: Bearer <MT5_BRIDGE_SECRET> to the https bridge, and the secret nowhere else", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), headers: new Headers(init.headers) });
      return new Response(JSON.stringify({ symbol: "XAUUSD", bid: 4000, ask: 4000.3, digits: 2, time: null, quiet_seconds: 0 }), { status: 200 });
    }) as typeof fetch;
    try {
      const mt5 = await loadMt5({ MT5_BRIDGE_URL: "https://bridge.example.test", MT5_BRIDGE_SECRET: SECRET });
      assert.equal(mt5.mt5Configured, true);
      const tick = await mt5.getTick();
      assert.equal(tick.bid, 4000);
      assert.equal(seen.length, 1);
      assert.equal(seen[0].headers.get("authorization"), `Bearer ${SECRET}`);
      assert.ok(!seen[0].url.includes(SECRET), "the secret must never be in the URL");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("the older MT5_BRIDGE_TOKEN name still works", async () => {
    const mt5 = await loadMt5({ MT5_BRIDGE_URL: "https://bridge.example.test", MT5_BRIDGE_TOKEN: SECRET });
    assert.equal(mt5.mt5Configured, true);
  });

  it("refuses a plain-http remote bridge, a short secret, or no secret (not configured, nothing sent)", async () => {
    assert.equal((await loadMt5({ MT5_BRIDGE_URL: "http://bridge.example.test", MT5_BRIDGE_SECRET: SECRET })).mt5Configured, false);
    assert.equal((await loadMt5({ MT5_BRIDGE_URL: "https://bridge.example.test", MT5_BRIDGE_SECRET: "short" })).mt5Configured, false);
    const none = await loadMt5({ MT5_BRIDGE_URL: "https://bridge.example.test" });
    assert.equal(none.mt5Configured, false);
    await assert.rejects(none.getTick(), /isn't set up/);
  });

  it("allows plain http only for a bridge on the same machine (local development)", async () => {
    assert.equal((await loadMt5({ MT5_BRIDGE_URL: "http://127.0.0.1:8000", MT5_BRIDGE_SECRET: SECRET })).mt5Configured, true);
    assert.equal((await loadMt5({ MT5_BRIDGE_URL: "http://localhost:8000", MT5_BRIDGE_SECRET: SECRET })).mt5Configured, true);
  });
});

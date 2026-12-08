/**
 * The broker's quote at the bridge's own cadence: the bridge refreshes its tick every 100 ms, so this
 * keeps a 100 ms in-memory copy with in-flight sharing. However many requests arrive, one server
 * instance asks the bridge at most ten times a second. A failed fast read falls back to lib/server/mt5.ts
 * getTick() (its retries, 1 s cache and 15 s down-time), and the fast path rests for 15 s.
 * lib/server/mt5.ts is left as is: the offline research freezes it by hash (see the dataset module of the research code).
 */
import "server-only";
import { BridgeError, MT5_SYMBOL, getTick, mt5Configured, type BridgeTick } from "./mt5";

const BRIDGE_URL = (process.env.MT5_BRIDGE_URL ?? "").trim().replace(/\/+$/, "");
const BRIDGE_TOKEN = (process.env.MT5_BRIDGE_SECRET || process.env.MT5_BRIDGE_TOKEN || "").trim();

export const QUOTE_TTL_MS = 100;
const FAST_TIMEOUT_MS = 1_500;
const FAST_REST_MS = 15_000;

let value: { at: number; tick: BridgeTick } | null = null;
let inflight: Promise<BridgeTick> | null = null;
let restUntil = 0;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

async function fastRead(): Promise<BridgeTick> {
  const res = await fetch(`${BRIDGE_URL}/api/tick`, {
    headers: { Authorization: `Bearer ${BRIDGE_TOKEN}`, Accept: "application/json", "ngrok-skip-browser-warning": "1" },
    cache: "no-store",
    signal: AbortSignal.timeout(FAST_TIMEOUT_MS),
  });
  const t = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !t || !num(t.bid) || !num(t.ask) || !(t.bid > 0) || !(t.ask >= t.bid)) throw new BridgeError("MT5 bridge: no usable tick.");
  return {
    symbol: typeof t.symbol === "string" ? t.symbol : MT5_SYMBOL,
    bid: t.bid,
    ask: t.ask,
    spread: Math.round((t.ask - t.bid) * 100) / 100,
    digits: num(t.digits) ? t.digits : 2,
    time: typeof t.time === "string" ? t.time : null,
    quietSeconds: num(t.quiet_seconds) ? t.quiet_seconds : 0,
  };
}

/** The live tick, at most 100 ms old (or getTick()'s copy when the fast path is resting). */
export function getLiveTick(): Promise<BridgeTick> {
  if (!mt5Configured) return getTick(); // throws the "not set up" BridgeError
  if (value && Date.now() - value.at < QUOTE_TTL_MS) return Promise.resolve(value.tick);
  if (Date.now() < restUntil) return getTick();
  inflight ??= fastRead()
    .catch(() => {
      restUntil = Date.now() + FAST_REST_MS;
      return getTick();
    })
    .then((tick) => {
      value = { at: Date.now(), tick };
      return tick;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

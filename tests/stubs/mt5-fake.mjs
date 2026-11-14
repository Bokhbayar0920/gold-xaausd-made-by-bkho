// A stand-in for lib/server/mt5.ts: candles and a tick from globalThis.__fakeMt5 (no bridge, no network).
const state = (globalThis.__fakeMt5 ??= { bars: {}, down: false });

export class BridgeError extends Error {}
export const MT5_SYMBOL = "XAUUSD";
export const mt5Configured = true;
export const MT5_BARS = {};

export async function getTick() {
  if (state.down) throw new BridgeError("bridge down (test)");
  return { bid: 4000, ask: 4000.3, spread: 0.3, time: new Date().toISOString(), quietSeconds: 0 };
}

export async function getCandles(tf) {
  if (state.down) throw new BridgeError("bridge down (test)");
  const bars = state.bars[tf];
  if (!bars) throw new Error(`no ${tf} bars (test)`);
  return bars.map((c) => ({ ...c }));
}

export const liveSpread = (tick, fallback) => (tick && Number.isFinite(tick.spread) && tick.spread > 0 ? tick.spread : fallback);
export const candleTtlSeconds = () => 1;
export const parseBars = (x) => x;

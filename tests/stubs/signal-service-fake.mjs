// A stand-in for lib/server/signal-service.ts: returns what the test put in globalThis.__fakeSignals.
const state = (globalThis.__fakeSignals ??= { signal: null, background: { source: "mt5", spread: 0.3, spot: 4000, states: {}, range: {} } });

export async function computeSignal() {
  if (!state.signal) throw new Error("no fake signal set");
  return structuredClone(state.signal);
}

export async function computeBackgroundSetups() {
  return structuredClone(state.background);
}

// A stand-in for lib/server/signal-service.ts: returns what the test put in globalThis.__fakeSignals.
const noMulti = {
  status: "unavailable",
  note: "test",
  generatedAt: new Date(0).toISOString(),
  primary: null,
  regimes: [],
  modules: [],
  zones: [],
  decision: { verdict: "WAIT", selected: null, supporting: [], signals: [], rejected: [], conflicts: null, reasons: [] },
  live: false,
};
const state = (globalThis.__fakeSignals ??= { signal: null, background: { source: "mt5", spread: 0.3, spot: 4000, states: {}, range: {}, multi: noMulti } });

export async function computeSignal() {
  if (!state.signal) throw new Error("no fake signal set");
  return structuredClone(state.signal);
}

export async function computeBackgroundSetups() {
  return structuredClone({ multi: noMulti, ...state.background });
}

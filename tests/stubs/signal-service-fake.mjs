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
  watchlist: [],
  guard: { blocked: false, reason: null, todayR: 0, lossStreak: 0, limits: { maxDailyLossR: 3, maxConsecutiveLosses: 4 } },
  tracked: [],
  engine: "legacy",
  live: false,
};
const state = (globalThis.__fakeSignals ??= { signal: null, background: { source: "mt5", spread: 0.3, spot: 4000, states: {}, range: {}, multi: noMulti } });

export async function computeSignal() {
  if (!state.signal) throw new Error("no fake signal set");
  return structuredClone(state.signal);
}

export async function computeBackgroundSetups() {
  const bg = structuredClone({ multi: noMulti, ...state.background });
  // Tests may set a partial multi state: fill in what they leave out.
  bg.multi = { ...structuredClone(noMulti), ...bg.multi };
  return bg;
}

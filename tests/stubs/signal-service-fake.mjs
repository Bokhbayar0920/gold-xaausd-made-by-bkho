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

// The live engine's view (lib/signal/live) for alerts: tests put a LiveSetupState in background.live.
export async function computeLiveSetups() {
  const bg = structuredClone(state.background);
  return { source: bg.source, spread: bg.spread, spot: bg.spot, live: bg.source === "mt5" ? (bg.live ?? null) : null };
}

// The on-demand scan (lib/signal/live/scanner.ts): tests put a ScanResult in background.scan.
export async function computeScan() {
  const bg = structuredClone(state.background);
  const dataSource = { provider: bg.source, instrumentType: bg.source === "mt5" ? "spot" : "futures_fallback", symbol: "XAUUSD", spread: bg.spread, tickAgeMs: 0, isDelayed: bg.source !== "mt5", updatedAt: new Date(0).toISOString() };
  return { source: bg.source, scan: bg.scan, dataSource };
}

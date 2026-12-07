// A stand-in for lib/server/alert-dispatch.ts: records what would have been broadcast.
const sent = (globalThis.__fakeDispatched ??= []);

// Channels count as configured, so the cron route goes on to decide what to send.
export const fcmConfigured = false;
export const telegramConfigured = true;

export async function dispatchSetupAlert(setup, source) {
  sent.push({ kind: "strict", setup: structuredClone(setup), source });
  return { status: "sent", recipients: 1 };
}

export async function dispatchStrategyAlert(setup, source) {
  sent.push({ kind: "strategy", setup: structuredClone(setup), source });
  return { status: "sent", recipients: 1 };
}

export async function dispatchWatchAlert(entry, source) {
  sent.push({ kind: "watch", setup: structuredClone(entry), source });
  return { status: "sent", recipients: 1 };
}

export async function dispatchLiveAlert(alert, source) {
  sent.push({ kind: "live", setup: structuredClone(alert), source });
  return { status: "sent", recipients: 1 };
}

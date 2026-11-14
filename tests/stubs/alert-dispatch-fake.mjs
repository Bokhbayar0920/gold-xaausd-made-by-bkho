// A stand-in for lib/server/alert-dispatch.ts: records what would have been broadcast.
const sent = (globalThis.__fakeDispatched ??= []);

export const fcmConfigured = false;
export const telegramConfigured = false;

export async function dispatchSetupAlert(setup, source) {
  sent.push({ setup: structuredClone(setup), source });
  return { status: "sent", recipients: 1 };
}

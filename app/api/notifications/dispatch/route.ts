/**
 * POST /api/notifications/dispatch  { id }
 * Authorization: Bearer <access token> of the site owner (lib/server/owner.ts).
 *
 * The owner's open dashboard reports each new locked live setup (lib/signal/live) it sees, by lock id
 * (tf:type:side:barTime), so alerts go out without waiting for the next background run
 * (/api/cron/setup-alerts).
 *
 * The request is only a hint. The id is broadcast only if the server's own live engine run
 * (computeLiveSetups: the broker's MT5 data) reports that setup right now, and it's the SERVER's copy
 * that goes out (levels, type, time), under the same rules as the background job (reward at least
 * twice the risk, triggered within the alert window). A stolen owner session can't push a made-up or
 * edited signal. Whichever sender comes first sends; the other sees "duplicate".
 */
import { MIN_ALERT_RR } from "@/lib/alerts";
import { LIVE_ID_PATTERN, isFreshLive, toLiveAlert } from "@/lib/live-alerts";
import { dispatchLiveAlert } from "@/lib/server/alert-dispatch";
import { readJson } from "@/lib/server/http";
import { fail, noStore } from "@/lib/server/notify-route";
import { isOwner } from "@/lib/server/owner";
import { computeLiveSetups } from "@/lib/server/signal-service";
import { verifyRequestUser } from "@/lib/server/supabase-admin";

/** Each user's recent sends: a stuck client can't flood everyone's phones. */
const recent = new Map<string, number[]>();

export async function POST(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return fail("SIGN_IN", "Sign in first.", 401);
  if (!(await isOwner(user))) return fail("NOT_ALLOWED", "Only the account owner's dashboard sends alerts.", 403);
  const body = await readJson<{ id?: unknown }>(request);
  const id = body?.id;
  if (typeof id !== "string" || !LIVE_ID_PATTERN.test(id)) return fail("BAD_REQUEST", "That isn't a valid setup id.", 400);

  const now = Date.now();
  const mine = (recent.get(user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 6) return fail("TOO_MANY", "Too many alerts in the last minute.", 429);
  recent.set(user.id, [...mine, now]);

  let state: Awaited<ReturnType<typeof computeLiveSetups>>;
  try {
    state = await computeLiveSetups(new Date(now));
  } catch (err) {
    console.error("[notifications/dispatch] verification failed:", err instanceof Error ? err.message : err);
    return fail("UNVERIFIED", "The setup couldn't be checked right now.", 503);
  }
  if (state.source !== "mt5" || !state.live) return fail("PAUSED", "Setup alerts are paused: no real-time MT5 data.", 503);
  const own = state.live.setups.find((s) => s.id === id);
  if (!own) return fail("UNKNOWN_SETUP", "The server's engine has no such locked setup.", 409);
  const alert = toLiveAlert(own);
  if (!alert || alert.rewardToRisk < MIN_ALERT_RR - 0.01 || !isFreshLive(alert, now)) {
    return fail("NOT_ALERTABLE", "That setup is outside the alert rules (reward under 2x the risk, or too old).", 409);
  }

  const result = await dispatchLiveAlert(alert, "dashboard");
  if (result.status === "failed") return fail("SEND_FAILED", "No alert could be delivered. Check the server log.", 502);
  return Response.json(result, { headers: noStore });
}

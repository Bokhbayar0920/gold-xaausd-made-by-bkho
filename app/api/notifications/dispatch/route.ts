/**
 * POST /api/notifications/dispatch  { setup }
 * Authorization: Bearer <access token> of the site owner (lib/server/owner.ts).
 *
 * The owner's open dashboard reports each new Strict Trend setup it sees, so alerts go out without
 * waiting for the next background run (/api/cron/setup-alerts).
 *
 * The request is only a hint. The setup it names is broadcast only if the server's own engine run
 * (computeBackgroundSetups: the broker's MT5 data, the unchanged Strict Trend engine) has it
 * running right now, and it's the SERVER's copy that goes out (levels, pattern, time), with the
 * same rules as the background job (reward at least twice the risk, triggered within the alert
 * window). So even a stolen owner session can't push a made-up or edited signal to Premium users.
 * Whichever of the two senders comes first sends; the other sees "duplicate".
 */
import { MIN_ALERT_RR, isFreshTrigger, parseAlertSetup } from "@/lib/alerts";
import { dispatchSetupAlert } from "@/lib/server/alert-dispatch";
import { readJson } from "@/lib/server/http";
import { fail, noStore } from "@/lib/server/notify-route";
import { isOwner } from "@/lib/server/owner";
import { computeBackgroundSetups } from "@/lib/server/signal-service";
import { verifyRequestUser } from "@/lib/server/supabase-admin";
import type { ActiveSetup } from "@/lib/signal/setups/types";

/** Each user's recent sends: a stuck client can't flood everyone's phones. */
const recent = new Map<string, number[]>();

/** The server's own running Strict Trend setup with this id, or null. */
async function serverSetup(id: string, now: Date): Promise<{ setup: ActiveSetup | null; live: boolean }> {
  const { source, states } = await computeBackgroundSetups(now);
  if (source !== "mt5") return { setup: null, live: false };
  for (const state of Object.values(states)) {
    const found = (state?.active ?? []).find((s) => s.id === id);
    if (found) return { setup: found, live: true };
  }
  return { setup: null, live: true };
}

export async function POST(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return fail("SIGN_IN", "Sign in first.", 401);
  if (!(await isOwner(user))) return fail("NOT_ALLOWED", "Only the account owner's dashboard sends alerts.", 403);
  const body = await readJson<{ setup?: unknown }>(request);
  const claimed = parseAlertSetup(body?.setup);
  if (!claimed) return fail("BAD_REQUEST", "That isn't a valid setup.", 400);

  const now = Date.now();
  const mine = (recent.get(user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 6) return fail("TOO_MANY", "Too many alerts in the last minute.", 429);
  recent.set(user.id, [...mine, now]);

  let verified: Awaited<ReturnType<typeof serverSetup>>;
  try {
    verified = await serverSetup(claimed.id, new Date(now));
  } catch (err) {
    console.error("[notifications/dispatch] verification failed:", err instanceof Error ? err.message : err);
    return fail("UNVERIFIED", "The setup couldn't be checked right now.", 503);
  }
  if (!verified.live) return fail("PAUSED", "Setup alerts are paused: no real-time MT5 data.", 503);
  const setup = verified.setup;
  if (!setup) return fail("UNKNOWN_SETUP", "The server's engine has no such running setup.", 409);
  if (setup.levels.rewardToRisk < MIN_ALERT_RR || !isFreshTrigger(setup, now)) {
    return fail("NOT_ALERTABLE", "That setup is outside the alert rules (reward under 2x the risk, or too old).", 409);
  }

  const result = await dispatchSetupAlert(setup, "dashboard");
  if (result.status === "failed") return fail("SEND_FAILED", "No alert could be delivered. Check the server log.", 502);
  return Response.json(result, { headers: noStore });
}

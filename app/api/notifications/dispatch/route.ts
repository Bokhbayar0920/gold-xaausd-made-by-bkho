/**
 * POST /api/notifications/dispatch  { setup }
 * Authorization: Bearer <access token> of the site owner (lib/server/owner.ts).
 *
 * The owner's open dashboard reports each new setup it sees (Strict Trend or Active / Range), so alerts go out without
 * waiting for the next background run (/api/cron/setup-alerts). The setup is checked field
 * by field (lib/alerts.ts parseAlertSetup) and broadcast through the same sender, which
 * claims it first: whichever comes first sends, the other sees "duplicate".
 */
import { parseAlertSetup } from "@/lib/alerts";
import { dispatchSetupAlert } from "@/lib/server/alert-dispatch";
import { fail, noStore } from "@/lib/server/notify-route";
import { verifyRequestUser } from "@/lib/server/supabase-admin";
import { isOwner } from "@/lib/server/owner";

/** Each user's recent sends: a stuck client can't flood everyone's phones. */
const recent = new Map<string, number[]>();

export async function POST(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) return fail("SIGN_IN", "Sign in first.", 401);
  if (!(await isOwner(user))) return fail("NOT_ALLOWED", "Only the account owner's dashboard sends alerts.", 403);
  const body = (await request.json().catch(() => null)) as { setup?: unknown } | null;
  const setup = parseAlertSetup(body?.setup);
  if (!setup) return fail("BAD_REQUEST", "That isn't a valid setup.", 400);

  const now = Date.now();
  const mine = (recent.get(user.id) ?? []).filter((t) => now - t < 60_000);
  if (mine.length >= 6) return fail("TOO_MANY", "Too many alerts in the last minute.", 429);
  recent.set(user.id, [...mine, now]);

  const result = await dispatchSetupAlert(setup, "dashboard");
  if (result.status === "failed") return fail("SEND_FAILED", "No alert could be delivered. Check the server log.", 502);
  return Response.json(result, { headers: noStore });
}

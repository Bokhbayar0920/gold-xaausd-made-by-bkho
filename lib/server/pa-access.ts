/** Who may open the R003 monitor routes: the site owner only (an UNTESTED hypothesis is not a subscriber product). Server-only. */
import "server-only";
import { noStore } from "./notify-route";
import { isOwner } from "./owner";
import { verifyRequestUser } from "./supabase-admin";

export async function requireOwner(request: Request): Promise<Response | null> {
  const user = await verifyRequestUser(request);
  if (!user) return Response.json({ error: "Sign in first.", code: "SIGN_IN" }, { status: 401, headers: noStore });
  if (!(await isOwner(user))) return Response.json({ error: "Only the account owner can open the price-action monitor.", code: "NOT_ALLOWED" }, { status: 403, headers: noStore });
  return null;
}

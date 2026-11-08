/**
 * POST /api/admin/users/{id}/plan  { "plan": "premium" | "free" }
 * Authorization: Bearer <access token>
 *
 * Grants or revokes Premium. Admin only: the full check runs on every request.
 * The plan is written to the user's app_metadata with the service key (users
 * can't edit app_metadata), together with when and by whom. Existing
 * app_metadata (e.g. the sign-in provider) is kept.
 *
 * The change reaches the user's own access token on its next refresh (within
 * about an hour); server code that gates on the plan should read it from the
 * database, not the token, when it must be immediate.
 *
 * Bearer tokens (not cookies) authenticate this route, so a forged cross-site
 * request can't carry the admin's credentials.
 */
import type { AdminErrorResponse, AdminPlanRequest, AdminPlanResponse } from "@/lib/admin-api";
import { requireAdminRequest, toAdminRow } from "@/lib/server/admin";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const fail = (status: number, code: AdminErrorResponse["code"], error: string) =>
  Response.json({ error, code } satisfies AdminErrorResponse, { status, headers: noStore });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const check = await requireAdminRequest(request);
  if (!check.ok) return fail(check.status, check.code, check.error);

  const { id } = await params;
  if (!UUID.test(id)) return fail(400, "BAD_REQUEST", "Invalid user id.");
  const body = (await request.json().catch(() => null)) as Partial<AdminPlanRequest> | null;
  const plan = body?.plan;
  if (plan !== "premium" && plan !== "free") return fail(400, "BAD_REQUEST", 'Plan must be "premium" or "free".');

  const admin = getSupabaseAdmin()!;
  const { data: found, error: findError } = await admin.auth.admin.getUserById(id);
  if (findError || !found?.user) return fail(404, "NOT_FOUND", "No such user.");

  // Read-modify-write so the provider fields and anything else in app_metadata survive.
  const appMetadata = {
    ...(found.user.app_metadata ?? {}),
    plan,
    plan_updated_at: new Date().toISOString(),
    plan_updated_by: check.admin.email,
  };
  const { data: updated, error } = await admin.auth.admin.updateUserById(id, { app_metadata: appMetadata });
  if (error || !updated?.user) {
    console.error("[admin] plan update failed:", error?.message);
    return fail(502, "FAILED", "Couldn't update the plan.");
  }

  // Audit trail in the server log: who changed whom, to what.
  console.info(JSON.stringify({ event: "admin.plan", actor: check.admin.email, target: id, plan, at: appMetadata.plan_updated_at }));
  return Response.json({ user: toAdminRow(updated.user) } satisfies AdminPlanResponse, { headers: noStore });
}

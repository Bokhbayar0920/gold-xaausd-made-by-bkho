/**
 * GET /api/admin/users?page=1  (Authorization: Bearer <access token>)
 *
 * Every registered user (Supabase Auth), 50 per page, newest accounts as
 * Supabase returns them. Admin only: the full check runs on every request.
 */
import type { AdminErrorResponse, AdminUsersResponse } from "@/lib/admin-api";
import { requireAdminRequest, toAdminRow } from "@/lib/server/admin";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";

const PER_PAGE = 50;
const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const fail = (status: number, code: AdminErrorResponse["code"], error: string) =>
  Response.json({ error, code } satisfies AdminErrorResponse, { status, headers: noStore });

export async function GET(request: Request) {
  const check = await requireAdminRequest(request);
  if (!check.ok) return fail(check.status, check.code, check.error);

  const raw = new URL(request.url).searchParams.get("page") ?? "1";
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > 10_000) return fail(400, "BAD_REQUEST", "Invalid page.");

  const admin = getSupabaseAdmin()!;
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PER_PAGE });
  if (error) {
    console.error("[admin] listUsers failed:", error.message);
    return fail(502, "FAILED", "Couldn't load users from the database.");
  }
  const users = data.users.map(toAdminRow);
  const total = "total" in data && typeof data.total === "number" ? data.total : null;
  const body: AdminUsersResponse = {
    users,
    page,
    perPage: PER_PAGE,
    total,
    hasMore: total !== null ? page * PER_PAGE < total : users.length === PER_PAGE,
  };
  return Response.json(body, { headers: noStore });
}

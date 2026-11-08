/**
 * GET /api/admin/me  (Authorization: Bearer <access token>)
 *
 * Whether the caller is the admin, so the UI can show the "Admin Dashboard"
 * link without the client ever knowing the admin's address. The answer comes
 * from the full server check (lib/server/admin.ts).
 */
import type { AdminErrorResponse, AdminMeResponse } from "@/lib/admin-api";
import { confirmAdmin, isAdminEmail } from "@/lib/server/admin";
import { verifyRequestUser } from "@/lib/server/supabase-admin";

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };

export async function GET(request: Request) {
  const user = await verifyRequestUser(request);
  if (!user) {
    return Response.json({ error: "Sign in first.", code: "UNAUTHENTICATED" } satisfies AdminErrorResponse, { status: 401, headers: noStore });
  }
  const admin = isAdminEmail(user.email) ? await confirmAdmin(user.id) : null;
  return Response.json({ admin: admin !== null } satisfies AdminMeResponse, { headers: noStore });
}

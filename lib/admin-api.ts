/**
 * Request and response shapes of the admin API (app/api/admin/*). Every route
 * re-checks the caller on the server (lib/server/admin.ts): a valid session,
 * the exact admin email, confirmed. Calls carry `Authorization: Bearer <token>`.
 *
 *   GET  /api/admin/me                     -> AdminMeResponse      (any signed-in user; says whether they're the admin)
 *   GET  /api/admin/users?page=1           -> AdminUsersResponse   (admin only)
 *   POST /api/admin/users/{id}/plan        -> AdminPlanResponse    (admin only), body AdminPlanRequest
 *
 * Errors: AdminErrorResponse with 401 (not signed in), 403 (not the admin),
 * 400 (bad input), 404 (no such user), 503 (database not configured).
 */

export type Plan = "free" | "premium";

export interface AdminMeResponse {
  admin: boolean;
}

export interface AdminUserRow {
  id: string;
  email: string | null;
  /** ISO timestamps. */
  createdAt: string;
  lastSignInAt: string | null;
  /** The user confirmed their email address. */
  confirmed: boolean;
  plan: Plan;
  /** When the current plan was set, and by which admin (email), if it was set from the dashboard. */
  planUpdatedAt: string | null;
  planUpdatedBy: string | null;
  /** This row is the admin themself. */
  isAdmin: boolean;
}

export interface AdminUsersResponse {
  users: AdminUserRow[];
  page: number;
  perPage: number;
  /** Total registered users, when Supabase reports it. */
  total: number | null;
  /** More pages exist after this one. */
  hasMore: boolean;
}

export interface AdminPlanRequest {
  plan: Plan;
}

export interface AdminPlanResponse {
  user: AdminUserRow;
}

export interface AdminErrorResponse {
  error: string;
  code: "UNAUTHENTICATED" | "FORBIDDEN" | "BAD_REQUEST" | "NOT_FOUND" | "NOT_CONFIGURED" | "FAILED";
}

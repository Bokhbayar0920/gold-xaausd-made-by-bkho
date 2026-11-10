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

/**
 * GET  /api/admin/notifications                          -> NotificationsSetupResponse
 * POST /api/admin/notifications  { action: "set-webhook" } -> NotificationsSetupResponse
 * Admin only. The server side of the alert setup: names and states, never secret values.
 * (The Firebase web values are checked in the browser: they're built into the page.)
 */
export interface NotificationsSetupResponse {
  /** Where Telegram should send updates for this deployment. */
  webhookUrl: string;
  telegram: {
    token: boolean;
    secret: "ok" | "missing" | "short" | "bad-chars";
    /** The bot's @username (TELEGRAM_BOT_USERNAME or asked from Telegram). */
    username: string | null;
    /** What Telegram has on file; null when it couldn't be asked (see webhookError). */
    webhook: { url: string; matches: boolean; pendingUpdates: number; lastError: string | null; lastErrorAt: string | null } | null;
    webhookError: string | null;
  };
  firebase: {
    /** FIREBASE_SERVICE_ACCOUNT: usable and accepted by Google ("ok"), or why not. */
    server: "ok" | "missing" | "not-json" | "incomplete" | "rejected";
    serverError: string | null;
    serverProject: string | null;
  };
  /** After POST: what Telegram answered to setWebhook. */
  setWebhook?: { ok: boolean; error: string | null };
}

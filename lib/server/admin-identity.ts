/**
 * Who the admin is, in one place. Server-only and dependency-free, so both
 * proxy.ts and lib/server/admin.ts can import it. Never import this from client
 * code: the UI asks GET /api/admin/me instead of knowing the address.
 */
import "server-only";

/** The only account allowed into /admin and the admin API. */
export const ADMIN_EMAIL = "bukhuu873@gmail.com";

/** Exact email match (trimmed, case-insensitive). A fast filter; never enough on its own. */
export const isAdminEmail = (email: unknown): boolean =>
  typeof email === "string" && email.trim().toLowerCase() === ADMIN_EMAIL;

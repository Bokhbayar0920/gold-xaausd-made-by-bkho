/**
 * Server-only Supabase access. Never import this from a client component:
 * the secret key bypasses row level security. `server-only` makes the
 * build fail if a client component ever imports it.
 */
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
// New key names first, legacy (anon / service_role) as fallback.
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const serverOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

let admin: SupabaseClient | null = null;
let verifier: SupabaseClient | null = null;

/** Client with the secret key, for recording and resolving signals. Null if not configured. */
export function getSupabaseAdmin(): SupabaseClient | null {
  if (!url || !secretKey) return null;
  admin ??= createClient(url, secretKey, serverOptions);
  return admin;
}

export interface VerifiedUser {
  id: string;
  email: string | null;
}

/**
 * The signed-in user behind a request, or null. Reads `Authorization:
 * Bearer <access token>` and verifies the token's signature with
 * getClaims(), so a forged or expired token is rejected. Anonymous
 * sign-ins (if ever enabled in the project) don't count as signed in.
 */
export async function verifyRequestUser(request: Request): Promise<VerifiedUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || !url || !publishableKey) return null;

  verifier ??= createClient(url, publishableKey, serverOptions);
  try {
    const { data, error } = await verifier.auth.getClaims(token);
    const claims = data?.claims;
    if (error || !claims?.sub || claims.role !== "authenticated" || claims.is_anonymous === true) return null;
    return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
  } catch {
    return null;
  }
}

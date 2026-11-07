/**
 * Browser Supabase client. Uses the publishable key, which is safe to ship:
 * row level security decides what it can read (see supabase/schema.sql).
 *
 * Sessions live in localStorage and the access token is sent to our own API
 * routes as a Bearer token, where the server verifies it (lib/server/supabase-admin.ts).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Referenced literally so Next.js inlines them into the client bundle.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
// New projects call it the publishable key; older ones the anon key. Either works.
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

/** False until both public env vars are set; the UI then explains what's missing. */
export const isSupabaseConfigured = url !== "" && publishableKey !== "";

let client: SupabaseClient | null = null;

/** The shared browser client, or null if Supabase isn't configured. */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  client ??= createClient(url, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}

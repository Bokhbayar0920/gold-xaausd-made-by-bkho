/**
 * Browser Supabase client. Uses the publishable key, which is safe to ship:
 * row level security decides what it can read (see supabase/schema.sql).
 *
 * Sessions live in cookies (via @supabase/ssr), so the server can see who is
 * signed in when a page is requested: proxy.ts and app/admin/layout.tsx use
 * that to keep /admin to the admin. API routes still get the access token as a
 * Bearer header and verify it themselves (lib/server/supabase-admin.ts), which
 * keeps them safe from cross-site request forgery.
 */
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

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
  client ??= createBrowserClient(url, publishableKey, {
    // "implicit" keeps email-confirmation links working when opened on another device
    // (the PKCE default needs the same browser that signed up).
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
  });
  return client;
}

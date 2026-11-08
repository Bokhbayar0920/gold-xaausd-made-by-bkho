/**
 * Next.js 16 Proxy (formerly middleware): the first gate in front of /admin.
 *
 * Reads the Supabase session from the auth cookies, verifies the token
 * (signature and expiry, via getClaims) and redirects anyone who isn't the
 * admin, signed in or not, to "/". This is the optimistic check the Next.js
 * docs recommend for Proxy: no database call. The full check (confirmed email,
 * pinned id, not banned) runs again in app/admin/layout.tsx and in every
 * /api/admin route, so nothing relies on this file alone.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAdminEmail } from "@/lib/server/admin-identity";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

const noStore = (res: NextResponse) => {
  res.headers.set("Cache-Control", "private, no-store");
  return res;
};

export async function proxy(request: NextRequest) {
  const home = () => noStore(NextResponse.redirect(new URL("/", request.url)));
  if (!url || !publishableKey) return home();

  // Lets Supabase refresh an expiring session: new cookies go on both the request
  // (for the page about to render) and the response (for the browser).
  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  try {
    const { data, error } = await supabase.auth.getClaims();
    const c = data?.claims;
    if (error || !c?.sub || c.role !== "authenticated" || c.is_anonymous === true || !isAdminEmail(c.email)) return home();
  } catch {
    return home();
  }
  return noStore(response);
}

export const config = {
  matcher: ["/admin", "/admin/:path*"],
};

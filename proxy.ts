/**
 * Next.js 16 Proxy (formerly middleware): the first gate in front of the API and /admin.
 *
 *   /api/*    rate limits per client IP (lib/rate-limit.ts): 429 with Retry-After before any route
 *             runs. Every route still does its own authentication and authorization.
 *   /admin    the same rate limit, then the optimistic admin check: reads the Supabase session
 *             from the auth cookies, verifies the token (signature and expiry, via getClaims) and
 *             redirects anyone who isn't the admin, signed in or not, to "/". No database call
 *             here; the full check (confirmed email, pinned id, not banned) runs again in
 *             app/admin/layout.tsx and in every /api/admin route, so nothing relies on this file
 *             alone.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { RateLimiter, bucketFor, clientIp } from "@/lib/rate-limit";
import { isAdminEmail } from "@/lib/server/admin-identity";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

const limiter = new RateLimiter();

const noStore = (res: NextResponse) => {
  res.headers.set("Cache-Control", "private, no-store");
  return res;
};

/** 429, or null when the request is within its budget. */
function rateLimited(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  const bucket = bucketFor(pathname, request.method);
  const decision = limiter.check(`${bucket.name}:${clientIp(request.headers)}`, bucket.limit);
  if (decision.allowed) return null;
  return NextResponse.json(
    { error: "Too many requests. Please slow down and try again shortly.", code: "RATE_LIMITED" },
    {
      status: 429,
      headers: {
        "Retry-After": String(decision.retryAfter),
        "RateLimit-Limit": String(decision.limit),
        "RateLimit-Remaining": "0",
        "Cache-Control": "no-store",
      },
    },
  );
}

async function adminGate(request: NextRequest): Promise<NextResponse> {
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

export async function proxy(request: NextRequest) {
  const limited = rateLimited(request);
  if (limited) return limited;
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();
  return adminGate(request);
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/:path*"],
};

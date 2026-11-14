/**
 * Request rate limits for the API, applied in proxy.ts before any route runs.
 *
 * A sliding one-minute window per client IP and bucket, kept in memory. On Vercel each server
 * instance has its own memory, so this caps abuse per instance (scraping loops, brute force,
 * floods); a global limit across instances needs Vercel's firewall rate-limit rules (DEPLOY.md).
 * Sign-in and sign-up themselves go straight to Supabase Auth, which rate-limits them.
 *
 * Budgets are far above what the dashboard does on its own (the signal refreshes every 1-5
 * minutes, the quote every 2 seconds), so a normal visitor, or a few sharing one network,
 * never meets them.
 */

export interface Bucket {
  /** Bucket name, also in the 429 body. */
  name: string;
  /** Requests allowed per window, per IP. */
  limit: number;
}

export const WINDOW_MS = 60_000;

/** Which budget a request draws from. Exported for the tests. */
export function bucketFor(pathname: string, method: string): Bucket {
  const write = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  if (pathname.startsWith("/api/admin")) return write ? { name: "admin-write", limit: 20 } : { name: "admin", limit: 60 };
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return { name: "admin-page", limit: 60 };
  if (pathname.startsWith("/api/signal")) return { name: "signal", limit: 40 };
  if (pathname.startsWith("/api/track-record") || pathname.startsWith("/api/history") || pathname.startsWith("/api/tier")) {
    return { name: "records", limit: 60 };
  }
  if (pathname.startsWith("/api/telegram/webhook")) return { name: "telegram", limit: 300 };
  if (pathname.startsWith("/api/cron")) return { name: "cron", limit: 30 };
  if (pathname.startsWith("/api/notifications") || pathname.startsWith("/api/trades")) {
    return write ? { name: "account-write", limit: 30 } : { name: "account", limit: 90 };
  }
  if (pathname.startsWith("/api/quote")) return { name: "quote", limit: 150 };
  return { name: "api", limit: 150 };
}

/**
 * The client's IP. On Vercel, x-real-ip and the first x-forwarded-for entry are set by the
 * platform from the connection, not taken from the client. Unknown: one shared "unknown" key.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ? forwarded.slice(0, 64) : "unknown";
}

export interface Decision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until a request is allowed again (0 when allowed). */
  retryAfter: number;
}

export class RateLimiter {
  private hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(windowMs = WINDOW_MS, maxKeys = 20_000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  check(key: string, limit: number, now = Date.now()): Decision {
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return { allowed: false, limit, remaining: 0, retryAfter: Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000)) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > this.maxKeys) this.prune(now);
    return { allowed: true, limit, remaining: limit - recent.length, retryAfter: 0 };
  }

  /** Drops keys with no request in the window (bounded memory under a flood of new IPs). */
  prune(now = Date.now()) {
    const since = now - this.windowMs;
    for (const [key, times] of this.hits) if (!times.some((t) => t > since)) this.hits.delete(key);
    // Still too many live keys: start over rather than grow without bound.
    if (this.hits.size > this.maxKeys) this.hits.clear();
  }
}

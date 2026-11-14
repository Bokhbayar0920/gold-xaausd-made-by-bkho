/**
 * Sent with every response (https://xauusdanalyzer.online and every deployment).
 *
 * No full script/connect Content-Security-Policy yet: the app talks to Finnhub (wss), the price
 * relay, Supabase, Firebase and Yahoo, and a wrong policy silently breaks the live price, so it
 * needs its own testing pass. The CSP below only sets the directives that can't break a page:
 * no framing, no <base> or plugin tricks, forms post only here.
 */
export const SECURITY_HEADERS: { key: string; value: string }[] = [
  // HTTPS only, for two years, subdomains included, eligible for the browsers' preload list.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // Don't let browsers guess content types (stops some script-injection tricks).
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Nobody may frame the dashboard (clickjacking the sign-in or alert settings).
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  // Send only the origin to other sites, never full URLs.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // No other site's window can keep a handle on this one (sign-in is email + password, no popups).
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // The app needs none of these browser features. (Notifications aren't a Permissions-Policy feature.)
  {
    key: "Permissions-Policy",
    value:
      "accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=(), browsing-topics=()",
  },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];


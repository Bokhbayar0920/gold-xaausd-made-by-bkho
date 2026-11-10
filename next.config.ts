import path from "node:path";
import type { NextConfig } from "next";

/**
 * Sent with every response. Vercel already adds HSTS on its domains, so it
 * isn't repeated here. No Content-Security-Policy yet: the app talks to
 * Finnhub (wss), Supabase and Yahoo, and a wrong CSP silently breaks the
 * live price, so it needs its own testing pass.
 */
const SECURITY_HEADERS = [
  // Don't let browsers guess content types (stops some script-injection tricks).
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Nobody may frame the dashboard (clickjacking the sign-in or alert settings).
  { key: "X-Frame-Options", value: "DENY" },
  // Send only the origin to other sites, never full URLs.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The app needs none of these browser features.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Don't advertise the framework in an x-powered-by header.
  poweredByHeader: false,
  // A package-lock.json further up the tree would otherwise be picked as the root (local builds).
  turbopack: { root: path.join(__dirname) },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        // The service worker (public/sw.js). Never HTTP-cached, so an updated worker
        // reaches phones on their next visit, and it may only load code from this site.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
      {
        // Firebase's push worker (public/firebase-messaging-sw.js): the same, except it loads
        // the Firebase SDK from Google's CDN and talks to Firebase's APIs.
        source: "/firebase-messaging-sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self' https://www.gstatic.com/firebasejs/; connect-src 'self' https://*.googleapis.com",
          },
        ],
      },
    ];
  },
};

export default nextConfig;

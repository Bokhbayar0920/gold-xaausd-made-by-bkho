import path from "node:path";
import type { NextConfig } from "next";
import { SECURITY_HEADERS } from "./lib/security-headers";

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

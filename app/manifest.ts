import type { MetadataRoute } from "next";

/**
 * Web app manifest, served by Next.js at /manifest.webmanifest and linked
 * from every page automatically. Colors match the dashboard canvas, so the
 * splash screen and status bar blend into the app.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Gold Desk: XAU/USD signals",
    short_name: "Gold Desk",
    description: "XAU/USD trade signal with buy-now and sell-now risk scenarios, technical evidence and macro drivers.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0c1016",
    theme_color: "#0c1016",
    categories: ["finance", "business"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // Android crops these to a circle, squircle etc.: the artwork sits inside the central safe zone.
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

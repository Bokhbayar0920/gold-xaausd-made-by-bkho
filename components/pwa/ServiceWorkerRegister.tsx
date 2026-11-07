"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js in production builds. In development it removes
 * any worker left over from a production run on the same localhost port,
 * so it can't serve stale files while you edit.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister()));
      return;
    }
    // updateViaCache "none": the browser always re-checks sw.js itself, so fixes ship on the next visit.
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // No worker means no offline page or asset cache; the app itself works the same.
    });
  }, []);
  return null;
}

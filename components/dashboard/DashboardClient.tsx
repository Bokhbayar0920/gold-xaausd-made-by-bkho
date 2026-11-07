"use client";

/**
 * Loads the dashboard in the browser only (no server render).
 *
 * The dashboard is entirely client-driven: live WebSocket prices, data
 * fetched after mount, auth from localStorage. Server-rendering it only
 * produced a loading screen, and browser extensions that stamp attributes
 * onto page elements before React hydrates (e.g. Bitdefender's
 * bis_skin_checked on every <div>) turned that into hydration errors.
 *
 * `ssr: false` must live in a Client Component; app/page.tsx (a Server
 * Component) renders this wrapper.
 */
import dynamic from "next/dynamic";

/**
 * The only markup the server sends. Deliberately free of <div>s (the
 * elements extensions stamp), and suppressHydrationWarning covers any
 * attribute an extension adds to these elements themselves.
 */
function LoadingShell() {
  return (
    <main suppressHydrationWarning className="grid min-h-dvh place-items-center p-4">
      <p suppressHydrationWarning className="text-sm text-fg-3" role="status">
        Loading Gold Desk…
      </p>
    </main>
  );
}

const Dashboard = dynamic(() => import("./Dashboard"), { ssr: false, loading: LoadingShell });

export default function DashboardClient() {
  return <Dashboard />;
}

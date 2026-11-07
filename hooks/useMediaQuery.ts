"use client";

import { useSyncExternalStore } from "react";

/**
 * Live result of a CSS media query. `serverValue` is used for server
 * rendering and the first hydration pass (the dashboard itself renders
 * client-only, so it sees the real value immediately).
 */
export function useMediaQuery(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** Tailwind's `lg` breakpoint: the multi-column dashboard layout. */
export const useIsDesktop = () => useMediaQuery("(min-width: 1024px)", true);

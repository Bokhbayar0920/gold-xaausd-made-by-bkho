"use client";

/**
 * Whether to show the owner's trading desk (and the daily-loss setting).
 *
 * Sticky: once the signed-in user has been seen allowed and configured,
 * it stays true for that user until sign-out or a different user, so a
 * failed /api/broker refresh or a momentary "not allowed" can't unmount the
 * kill switch in the middle of an emergency. Everyone else never sees the
 * desk or makes its requests.
 */
import { useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useTrading } from "@/components/trading/TradingProvider";

export function useDeskAccess(): boolean {
  const { status, userId } = useAuth();
  const { broker } = useTrading();
  const allowedNow = broker.status === "ready" && broker.data.allowed && broker.data.configured;
  const signedIn = status === "signed-in" && !!userId;
  const [seenFor, setSeenFor] = useState<string | null>(null);

  // Adjusting state while rendering (React's documented pattern for derived state): no extra effect pass.
  if (signedIn && allowedNow && seenFor !== userId) setSeenFor(userId);
  if (!signedIn && seenFor !== null) setSeenFor(null);

  return signedIn && (allowedNow || seenFor === userId);
}

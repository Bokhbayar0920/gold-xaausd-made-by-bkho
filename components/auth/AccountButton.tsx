"use client";

import { Landmark, LogOut, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useTrading } from "@/components/trading/TradingProvider";
import type { AdminMeResponse } from "@/lib/admin-api";
import { useAuth } from "./AuthProvider";

/**
 * Whether the signed-in user is the site admin, asked of the server (GET /api/admin/me)
 * once per user. The client never knows the admin's address; on any error the answer
 * is "no", so the link stays hidden. Hiding it is only cosmetic: /admin and the admin
 * API check the caller on the server either way.
 */
function useIsAdmin(): boolean {
  const { status, userId, getAccessToken } = useAuth();
  const [result, setResult] = useState<{ userId: string; admin: boolean } | null>(null);

  useEffect(() => {
    if (status !== "signed-in" || !userId) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        if (!token) return;
        const res = await fetch("/api/admin/me", { headers: { Authorization: `Bearer ${token}` } });
        const body = res.ok ? ((await res.json()) as AdminMeResponse) : null;
        if (!cancelled) setResult({ userId, admin: body?.admin === true });
      } catch {
        if (!cancelled) setResult({ userId, admin: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, userId, getAccessToken]);

  // An answer for a previous user (before sign-out or a switch) never counts.
  return status === "signed-in" && result !== null && result.userId === userId && result.admin;
}

/** Sign-in button, or the signed-in email with a sign-out control. */
export function AccountButton() {
  const { status, email, openAuth, signOut } = useAuth();
  const { openBrokerSettings } = useTrading();
  const { t } = useI18n();
  const isAdmin = useIsAdmin();
  if (status === "disabled" || status === "loading") return null;

  if (status === "signed-in") {
    return (
      <div className="flex items-center gap-1 text-xs text-fg-2 sm:gap-2">
        {/* Phones: icons only (the labels stay readable to screen readers) */}
        <UserRound aria-hidden className="hidden size-3.5 text-fg-3 sm:block" />
        <span className="hidden max-w-40 truncate sm:inline" title={email ?? undefined}>
          {email}
        </span>
        {isAdmin && (
          <Link
            href="/admin"
            title={t.admin.navLink}
            className="inline-flex items-center gap-1 rounded p-2.5 text-fg-3 hover:text-fg sm:px-1.5 sm:py-1"
          >
            <ShieldCheck aria-hidden className="size-4 sm:size-3.5" />
            <span className="sr-only sm:not-sr-only">{t.admin.navLink}</span>
          </Link>
        )}
        <button
          type="button"
          onClick={openBrokerSettings}
          title={t.account.broker}
          className="inline-flex items-center gap-1 rounded p-2.5 text-fg-3 hover:text-fg sm:px-1.5 sm:py-1"
        >
          <Landmark aria-hidden className="size-4 sm:size-3.5" />
          <span className="sr-only sm:not-sr-only">{t.account.broker}</span>
        </button>
        <button
          type="button"
          onClick={() => signOut()}
          title={email ? `${t.account.signOut} (${email})` : t.account.signOut}
          className="inline-flex items-center gap-1 rounded p-2.5 text-fg-3 hover:text-fg sm:px-1.5 sm:py-1"
        >
          <LogOut aria-hidden className="size-4 sm:size-3.5" />
          <span className="sr-only sm:not-sr-only">{t.account.signOut}</span>
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => openAuth("sign-in")}
      className="rounded-md border border-line-strong px-3 py-1.5 text-xs font-medium text-fg hover:bg-raised"
    >
      {t.account.signIn}
    </button>
  );
}

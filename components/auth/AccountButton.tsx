"use client";

import { Landmark, LogOut, UserRound } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useTrading } from "@/components/trading/TradingProvider";
import { useAuth } from "./AuthProvider";

/** Sign-in button, or the signed-in email with a sign-out control. */
export function AccountButton() {
  const { status, email, openAuth, signOut } = useAuth();
  const { openBrokerSettings } = useTrading();
  const { t } = useI18n();
  if (status === "disabled" || status === "loading") return null;

  if (status === "signed-in") {
    return (
      <div className="flex items-center gap-1 text-xs text-fg-2 sm:gap-2">
        {/* Phones: icons only (the labels stay readable to screen readers) */}
        <UserRound aria-hidden className="hidden size-3.5 text-fg-3 sm:block" />
        <span className="hidden max-w-40 truncate sm:inline" title={email ?? undefined}>
          {email}
        </span>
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

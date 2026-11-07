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
      <div className="flex items-center gap-2 text-xs text-fg-2">
        <UserRound aria-hidden className="size-3.5 text-fg-3" />
        <span className="max-w-40 truncate" title={email ?? undefined}>
          {email}
        </span>
        <button
          type="button"
          onClick={openBrokerSettings}
          className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-fg-3 hover:text-fg"
        >
          <Landmark aria-hidden className="size-3.5" />
          {t.account.broker}
        </button>
        <button
          type="button"
          onClick={() => signOut()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-fg-3 hover:text-fg"
        >
          <LogOut aria-hidden className="size-3.5" />
          {t.account.signOut}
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

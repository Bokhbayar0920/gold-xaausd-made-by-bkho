"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { TIER_RULES } from "@/lib/tier/access";
import { cn } from "@/lib/cn";
import { useAuth } from "./AuthProvider";

/**
 * Blurs placeholder content over withheld data. Signed out it asks the visitor to sign in; signed in
 * on the Free plan it explains the delay and links to the plans. The children must be placeholders:
 * real levels never reach a Free browser (the server sends a preview), so the blur is presentation,
 * not protection.
 */
export function LockedOverlay({
  children,
  message,
  className,
}: {
  children: React.ReactNode;
  /** Shown to signed-out visitors; signed-in Free accounts see the plan message. */
  message?: string;
  className?: string;
}) {
  const { status, openAuth } = useAuth();
  const { t } = useI18n();
  const disabled = status === "disabled";
  const signedIn = status === "signed-in";
  return (
    <div className={cn("relative", className)}>
      <div aria-hidden className="pointer-events-none select-none blur-[6px] saturate-50">
        {children}
      </div>
      <div className="absolute inset-0 grid place-items-center bg-panel/40 p-4">
        <div className="max-w-xs text-center">
          <Lock aria-hidden className="mx-auto size-5 text-fg-2" />
          <p className="mt-2 text-sm font-medium text-fg">
            {signedIn ? t.tier.lockedLevels(TIER_RULES.freeDelayMinutes) : (message ?? t.locked.levels)}
          </p>
          {disabled ? (
            <p className="mt-2 text-xs text-fg-3">
              {t.locked.notConfigured} <code className="num">.env.local</code>
            </p>
          ) : signedIn ? (
            <div className="mt-3 flex justify-center">
              <Link href="/pricing" className="rounded-md bg-fg px-3.5 py-1.5 text-sm font-semibold text-canvas hover:bg-fg/90">
                {t.tier.upgrade}
              </Link>
            </div>
          ) : (
            <div className="mt-3 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => openAuth("sign-in")}
                className="rounded-md bg-fg px-3.5 py-1.5 text-sm font-semibold text-canvas hover:bg-fg/90"
              >
                {t.account.signIn}
              </button>
              <button
                type="button"
                onClick={() => openAuth("sign-up")}
                className="rounded-md border border-line-strong px-3.5 py-1.5 text-sm text-fg-2 hover:text-fg"
              >
                {t.locked.createAccount}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

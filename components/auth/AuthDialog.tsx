"use client";

import { LoaderCircle, MailCheck, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { RiskDisclaimer } from "@/components/legal/RiskDisclaimer";
import { cn } from "@/lib/cn";
import { useAuth, type AuthMode } from "./AuthProvider";

/**
 * Sign in / create account. A native <dialog> opened with showModal(), so
 * focus is trapped, Escape closes it and the page behind is inert.
 */
export function AuthDialog({ initialMode, onClose }: { initialMode: AuthMode; onClose: () => void }) {
  const { status, signIn, signUp } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmSent, setConfirmSent] = useState(false);
  // Sign-up only: the risk and jurisdiction notice must be acknowledged before an account is created.
  const [ack, setAck] = useState(false);
  const { t } = useI18n();
  const ids = { title: useId(), email: useId(), password: useId(), error: useId(), ack: useId() };

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // Close once the session arrives (sign-in, or a confirmed sign-up).
  useEffect(() => {
    if (status === "signed-in") onClose();
  }, [status, onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    if (mode === "sign-in") {
      const { error } = await signIn(email.trim(), password);
      setError(error);
    } else {
      if (!ack) {
        setError(t.legal.ack);
        setBusy(false);
        return;
      }
      const { error, needsConfirmation } = await signUp(email.trim(), password);
      setError(error);
      if (!error && needsConfirmation) setConfirmSent(true);
    }
    setBusy(false);
  };

  const isSignUp = mode === "sign-up";

  return (
    <dialog
      ref={ref}
      aria-labelledby={ids.title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="motion-modal m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-0 text-fg backdrop:bg-canvas/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={ids.title} className="text-base font-semibold">
            {confirmSent ? "Check your inbox" : isSignUp ? "Create your account" : "Sign in to Gold Desk"}
          </h2>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="-m-1 rounded p-1 text-fg-3 hover:text-fg"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>

        {confirmSent ? (
          <div className="mt-4 text-sm leading-relaxed text-fg-2">
            <MailCheck aria-hidden className="mb-3 size-5 text-bull" />
            <p>
              We sent a confirmation link to <span className="text-fg">{email.trim()}</span>. Open it, then come back
              and sign in.
            </p>
            <button
              type="button"
              onClick={() => {
                setConfirmSent(false);
                setMode("sign-in");
              }}
              className="mt-5 w-full rounded-md bg-fg py-2 text-sm font-semibold text-canvas hover:bg-fg/90"
            >
              Go to sign in
            </button>
          </div>
        ) : (
          <>
            <p className="mt-1 text-sm text-fg-2">
              {isSignUp
                ? "Free plan: delayed setups, levels revealed after each setup closes, and the full public track record. Premium adds real-time levels and alerts."
                : "Sign in to your Gold Desk plan."}
            </p>

            <form onSubmit={submit} className="mt-5 space-y-4" noValidate={false}>
              <div>
                <label htmlFor={ids.email} className="text-xs text-fg-2">
                  Email
                </label>
                <input
                  id={ids.email}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby={error ? ids.error : undefined}
                  className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-base text-fg outline-none focus:border-focus sm:text-sm"
                />
              </div>
              <div>
                <label htmlFor={ids.password} className="text-xs text-fg-2">
                  Password{isSignUp && <span className="text-fg-3"> (at least 6 characters)</span>}
                </label>
                <input
                  id={ids.password}
                  type="password"
                  autoComplete={isSignUp ? "new-password" : "current-password"}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-describedby={error ? ids.error : undefined}
                  className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-base text-fg outline-none focus:border-focus sm:text-sm"
                />
              </div>

              {isSignUp && (
                <div className="space-y-2 rounded-md border border-line bg-canvas/60 p-3">
                  <RiskDisclaimer variant="compact" />
                  <label htmlFor={ids.ack} className="flex items-start gap-2 text-xs leading-relaxed text-fg-2">
                    <input
                      id={ids.ack}
                      type="checkbox"
                      required
                      checked={ack}
                      onChange={(e) => setAck(e.target.checked)}
                      className="mt-0.5 size-4 shrink-0 accent-[var(--color-fg)]"
                    />
                    <span>{t.legal.ack}</span>
                  </label>
                </div>
              )}

              {error && (
                <p id={ids.error} role="alert" className="text-sm text-bear">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || (isSignUp && !ack)}
                className={cn(
                  "flex w-full items-center justify-center gap-2 rounded-md bg-fg py-2 text-sm font-semibold text-canvas",
                  busy || (isSignUp && !ack) ? "opacity-70" : "hover:bg-fg/90",
                )}
              >
                {busy && <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />}
                {isSignUp ? "Create account" : "Sign in"}
              </button>
            </form>

            <p className="mt-4 text-center text-xs text-fg-3">
              {isSignUp ? "Already have an account?" : "New here?"}{" "}
              <button
                type="button"
                onClick={() => {
                  setMode(isSignUp ? "sign-in" : "sign-up");
                  setError(null);
                }}
                className="font-medium text-fg-2 underline-offset-2 hover:text-fg hover:underline"
              >
                {isSignUp ? "Sign in" : "Create an account"}
              </button>
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}

"use client";

import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { AuthDialog } from "./AuthDialog";

export type AuthStatus = "disabled" | "loading" | "signed-out" | "signed-in";
export type AuthMode = "sign-in" | "sign-up";

interface AuthContextValue {
  status: AuthStatus;
  email: string | null;
  /** Changes whenever the signed-in user changes; use it to refetch user-specific data. */
  userId: string | null;
  /** Current access token for our API routes, refreshed by Supabase as needed. */
  getAccessToken: () => Promise<string | null>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  /** `needsConfirmation` when the project requires email confirmation before first sign-in. */
  signUp: (email: string, password: string) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  signOut: () => Promise<void>;
  openAuth: (mode?: AuthMode) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>.");
  return ctx;
}

/** Supabase email/password auth for the whole app, plus the sign-in dialog. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>(isSupabaseConfigured ? "loading" : "disabled");
  const [dialog, setDialog] = useState<AuthMode | null>(null);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        setSession(data.session);
        setStatus(data.session ? "signed-in" : "signed-out");
      })
      .catch(() => setStatus("signed-out"));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setStatus(next ? "signed-in" : "signed-out");
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const getAccessToken = useCallback(async () => {
    const supabase = getSupabase();
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const supabase = getSupabase();
    if (!supabase) return { error: "Sign-in isn't configured yet." };
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? friendlyAuthError(error.message) : null };
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const supabase = getSupabase();
    if (!supabase) return { error: "Sign-up isn't configured yet.", needsConfirmation: false };
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) return { error: friendlyAuthError(error.message), needsConfirmation: false };
    return { error: null, needsConfirmation: data.session === null };
  }, []);

  const signOut = useCallback(async () => {
    await getSupabase()?.auth.signOut();
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      email: session?.user.email ?? null,
      userId: session?.user.id ?? null,
      getAccessToken,
      signIn,
      signUp,
      signOut,
      openAuth: (mode = "sign-in") => setDialog(mode),
    }),
    [status, session, getAccessToken, signIn, signUp, signOut],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {dialog && <AuthDialog initialMode={dialog} onClose={() => setDialog(null)} />}
    </AuthContext.Provider>
  );
}

/** Supabase's messages are terse; say what happened and what to do. */
function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return "That email and password don't match an account. Check both, or create an account.";
  if (m.includes("email not confirmed")) return "Confirm your email first: open the link we sent, then sign in.";
  if (m.includes("already registered")) return "An account with this email already exists. Sign in instead.";
  if (m.includes("password should be")) return message.replace(/^Password should be/i, "Your password should be");
  if (m.includes("rate limit")) return "Too many attempts. Wait a minute and try again.";
  return message;
}

"use client";

/**
 * Admin: is the trade-alert setup complete? One card with a row per piece:
 *   Telegram  token, webhook secret, the bot, and the webhook Telegram has on file (with its
 *             last delivery error), plus a button that registers the webhook correctly
 *   Firebase  the web config built into this page, and the server key (checked with Google)
 * Server facts come from /api/admin/notifications (names and states, never values). The web
 * config is checked here, in the browser: NEXT_PUBLIC_ values are built into the page, so what
 * this bundle holds is what every visitor's browser gets.
 */
import { BellRing, Check, CircleAlert, LoaderCircle, RefreshCw, Send, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { AdminErrorResponse, NotificationsSetupResponse } from "@/lib/admin-api";
import { cn } from "@/lib/cn";

// Literal references, so the build inlines each value (a dynamic lookup would always be empty).
const WEB_CONFIG: [string, string | undefined][] = [
  ["NEXT_PUBLIC_FIREBASE_API_KEY", process.env.NEXT_PUBLIC_FIREBASE_API_KEY],
  ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN],
  ["NEXT_PUBLIC_FIREBASE_PROJECT_ID", process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID],
  ["NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID", process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID],
  ["NEXT_PUBLIC_FIREBASE_APP_ID", process.env.NEXT_PUBLIC_FIREBASE_APP_ID],
  ["NEXT_PUBLIC_FIREBASE_VAPID_KEY", process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY],
];
// The VAPID key is about 87 characters; a shorter one is a copy slip (lib/firebase-client.ts checks the same).
const webMissing = WEB_CONFIG.filter(([name, v]) => !v?.trim() || (name.endsWith("VAPID_KEY") && v.trim().length <= 40)).map(([name]) => name);
const webProject = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || null;

type State = { status: "loading" } | { status: "error"; error: string } | { status: "ready"; data: NotificationsSetupResponse };

function Row({ ok, label, children }: { ok: boolean | null; label: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 border-t border-line px-4 py-2.5 first:border-t-0 sm:px-5">
      {ok === null ? (
        <LoaderCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-3 motion-safe:animate-spin" />
      ) : ok ? (
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-bull" />
      ) : (
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-bear" />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs text-fg-3">{label}</p>
        <div className={cn("mt-0.5 text-sm break-words", ok === false ? "text-bear" : "text-fg")}>{children}</div>
      </div>
    </li>
  );
}

export function NotificationsSetup() {
  const { t } = useI18n();
  const n = t.admin.notify;
  const { getAccessToken } = useAuth();
  const [state, setState] = useState<State>({ status: "loading" });
  const [busy, setBusy] = useState(false);

  const call = useCallback(
    async (method: "GET" | "POST") => {
      setBusy(true);
      try {
        const token = await getAccessToken();
        const res = await fetch("/api/admin/notifications", {
          method,
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
          body: method === "POST" ? JSON.stringify({ action: "set-webhook" }) : undefined,
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as NotificationsSetupResponse | AdminErrorResponse | null;
        if (!res.ok || !body || "error" in body) setState({ status: "error", error: body && "error" in body ? body.error : `HTTP ${res.status}` });
        else setState({ status: "ready", data: body });
      } catch (err) {
        setState({ status: "error", error: err instanceof Error ? err.message : "Network error" });
      } finally {
        setBusy(false);
      }
    },
    [getAccessToken],
  );

  useEffect(() => {
    void call("GET");
  }, [call]);

  const data = state.status === "ready" ? state.data : null;
  const tg = data?.telegram;
  const fb = data?.firebase;
  const loading = state.status === "loading";
  const canConnect = !!tg && tg.token && tg.secret === "ok";

  return (
    <section aria-labelledby="notify-setup-title" className="mt-px bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
        <h2 id="notify-setup-title" className="flex items-center gap-2 text-sm font-semibold text-fg">
          <BellRing aria-hidden className="size-4 text-fg-3" />
          {n.title}
        </h2>
        <button
          type="button"
          onClick={() => void call("GET")}
          disabled={busy}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-xs text-fg-2 hover:text-fg disabled:opacity-50"
        >
          <RefreshCw aria-hidden className={cn("size-3.5", busy && "motion-safe:animate-spin")} />
          {busy ? n.checking : n.refresh}
        </button>
      </div>

      {state.status === "error" && (
        <p role="alert" className="flex items-center gap-2 px-4 pb-4 text-sm text-bear sm:px-5">
          <CircleAlert aria-hidden className="size-4" />
          {n.failed} <span className="text-xs text-fg-3">{state.error}</span>
        </p>
      )}

      <div className="grid gap-px bg-line lg:grid-cols-2">
        {/* Telegram */}
        <div className="bg-panel pb-3">
          <h3 className="px-4 pb-1 text-xs font-semibold tracking-wide text-fg-2 uppercase sm:px-5">{n.telegram}</h3>
          <ul>
            <Row ok={loading ? null : !!tg?.token} label={n.token}>
              {loading ? "…" : tg?.token ? n.set : n.missing}
            </Row>
            <Row ok={loading ? null : tg?.secret === "ok"} label={n.secret}>
              {loading || !tg ? "…" : n.secretState[tg.secret]}
            </Row>
            <Row ok={loading ? null : !!tg?.username} label={n.bot}>
              {loading ? "…" : tg?.username ? `@${tg.username}` : "—"}
            </Row>
            <Row ok={loading ? null : !!tg?.webhook?.matches && !tg.webhook.lastError} label={n.webhook}>
              {loading || !tg ? (
                "…"
              ) : !tg.webhook ? (
                tg.webhookError
              ) : (
                <>
                  <span className="num block text-xs break-all">{tg.webhook.url || "—"}</span>
                  <span className="block">
                    {!tg.webhook.url ? n.webhookNone : tg.webhook.matches ? n.webhookOk : n.webhookOther(tg.webhook.url)}
                  </span>
                  {tg.webhook.lastError && (
                    <span className="mt-1 block text-xs text-bear">
                      {n.lastError(tg.webhook.lastError, tg.webhook.lastErrorAt ? tg.webhook.lastErrorAt.slice(0, 16).replace("T", " ") + " UTC" : "—")}
                    </span>
                  )}
                  {tg.webhook.pendingUpdates > 0 && <span className="mt-1 block text-xs text-fg-3">{n.pending(tg.webhook.pendingUpdates)}</span>}
                </>
              )}
            </Row>
          </ul>
          <div className="px-4 pt-2 sm:px-5">
            <button
              type="button"
              onClick={() => void call("POST")}
              disabled={busy || !canConnect}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-fg px-3 text-sm font-semibold text-canvas hover:bg-fg/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send aria-hidden className="size-3.5" />
              {n.connect}
            </button>
            <p className="mt-1.5 text-xs text-fg-3">{n.connectHint}</p>
            {data?.setWebhook && (
              <p role="status" className={cn("mt-1.5 text-xs", data.setWebhook.ok ? "text-bull" : "text-bear")}>
                {data.setWebhook.ok ? n.connectOk : n.connectFailed(data.setWebhook.error ?? "")}
              </p>
            )}
          </div>
        </div>

        {/* Firebase */}
        <div className="bg-panel pb-3">
          <h3 className="px-4 pb-1 text-xs font-semibold tracking-wide text-fg-2 uppercase sm:px-5">{n.firebase}</h3>
          <ul>
            <Row ok={webMissing.length === 0} label={n.web}>
              {webMissing.length === 0 ? (
                <>
                  {n.webOk}
                  {webProject && <span className="text-fg-3"> · {n.project(webProject)}</span>}
                </>
              ) : (
                n.webMissing(webMissing.join(", "))
              )}
            </Row>
            <Row ok={loading ? null : fb?.server === "ok"} label={n.server}>
              {loading || !fb ? (
                "…"
              ) : (
                <>
                  {n.serverState[fb.server]}
                  {fb.serverProject && <span className="text-fg-3"> · {n.project(fb.serverProject)}</span>}
                  {fb.serverError && <span className="num mt-1 block text-xs text-fg-3">{fb.serverError}</span>}
                </>
              )}
            </Row>
            {fb?.serverProject && webProject && fb.serverProject !== webProject && (
              <Row ok={false} label={n.firebase}>
                {n.projectMismatch(webProject, fb.serverProject)}
              </Row>
            )}
          </ul>
        </div>
      </div>

      <p className="flex items-start gap-2 border-t border-line px-4 py-3 text-xs text-fg-3 sm:px-5">
        <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
        {n.redeploy}
      </p>
    </section>
  );
}

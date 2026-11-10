/**
 * Trade-alert setup check for the admin page.
 *
 *   GET  /api/admin/notifications                           what's configured, what Telegram has on file
 *   POST /api/admin/notifications  { action: "set-webhook" }  point the bot at this deployment's webhook
 *
 * Admin only (lib/server/admin.ts, full check on every request). Reports variable names and
 * states, never their values. The webhook URL is APP_URL, else the address this request came
 * to, plus /api/telegram/webhook; setWebhook sends TELEGRAM_WEBHOOK_SECRET along, so the
 * secret never has to be typed into a browser URL.
 */
import type { AdminErrorResponse, NotificationsSetupResponse } from "@/lib/admin-api";
import { requireAdminRequest } from "@/lib/server/admin";
import { serviceAccountProblem, serviceAccountProject, verifyFcm } from "@/lib/server/fcm";
import { botUsername, setWebhook, telegramConfigured, webhookInfo, webhookSecretStatus } from "@/lib/server/telegram";

const noStore = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const fail = (status: number, code: AdminErrorResponse["code"], error: string) =>
  Response.json({ error, code } satisfies AdminErrorResponse, { status, headers: noStore });

function webhookUrl(request: Request): string {
  const base = process.env.APP_URL?.trim().replace(/\/+$/, "") || new URL(request.url).origin;
  return `${base}/api/telegram/webhook`;
}

async function status(request: Request): Promise<NotificationsSetupResponse> {
  const url = webhookUrl(request);
  const [info, username, fcm] = await Promise.all([
    telegramConfigured ? webhookInfo() : Promise.resolve({ error: "TELEGRAM_BOT_TOKEN is missing or malformed." }),
    botUsername(),
    serviceAccountProblem ? Promise.resolve(null) : verifyFcm(),
  ]);
  return {
    webhookUrl: url,
    telegram: {
      token: telegramConfigured,
      secret: webhookSecretStatus,
      username,
      webhook: "error" in info ? null : { ...info, matches: info.url === url },
      webhookError: "error" in info ? info.error : null,
    },
    firebase: {
      server: serviceAccountProblem ?? (fcm && !fcm.ok ? "rejected" : "ok"),
      serverError: fcm && !fcm.ok ? `${fcm.code}: ${fcm.message}` : null,
      serverProject: serviceAccountProject,
    },
  };
}

export async function GET(request: Request) {
  const check = await requireAdminRequest(request);
  if (!check.ok) return fail(check.status, check.code, check.error);
  return Response.json(await status(request), { headers: noStore });
}

export async function POST(request: Request) {
  const check = await requireAdminRequest(request);
  if (!check.ok) return fail(check.status, check.code, check.error);
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "set-webhook") return fail(400, "BAD_REQUEST", 'Unknown action (expected "set-webhook").');
  const result = await setWebhook(webhookUrl(request));
  console.info(JSON.stringify({ event: "admin.telegram_webhook", actor: check.admin.email, ok: result.ok, at: new Date().toISOString() }));
  return Response.json(
    { ...(await status(request)), setWebhook: result.ok ? { ok: true, error: null } : { ok: false, error: result.error } } satisfies NotificationsSetupResponse,
    { headers: noStore },
  );
}

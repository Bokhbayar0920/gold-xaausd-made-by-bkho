/**
 * Firebase Cloud Messaging through the Admin SDK. Server-only.
 *
 * Credentials: FIREBASE_SERVICE_ACCOUNT, the service account key JSON from the Firebase
 * console (Project settings -> Service accounts -> Generate new private key), pasted as is
 * or base64-encoded.
 */
import "server-only";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";

interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function readServiceAccount(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const v = JSON.parse(json) as { project_id?: string; client_email?: string; private_key?: string };
    if (!v.project_id || !v.client_email || !v.private_key) return null;
    return { projectId: v.project_id, clientEmail: v.client_email, privateKey: v.private_key.replace(/\\n/g, "\n") };
  } catch {
    console.error("[fcm] FIREBASE_SERVICE_ACCOUNT isn't valid JSON (or base64 JSON).");
    return null;
  }
}

const account = readServiceAccount();
export const fcmConfigured = account !== null;

let app: App | null = null;
function firebaseApp(): App {
  app ??= getApps().find((a) => a.name === "gold-desk") ?? initializeApp({ credential: cert(account!) }, "gold-desk");
  return app;
}

/** The address a tapped notification opens (FCM wants an absolute https URL). */
const APP_URL =
  process.env.APP_URL?.trim().replace(/\/+$/, "") ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");

/** Errors that mean the token will never work again: delete it. */
const DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);

export interface PushMessage {
  title: string;
  body: string;
  /** Same tag = one notification: a repeat replaces instead of stacking. */
  tag: string;
}

export async function sendFcm(tokens: string[], msg: PushMessage): Promise<{ sent: string[]; dead: string[]; failed: number }> {
  const out = { sent: [] as string[], dead: [] as string[], failed: 0 };
  if (!fcmConfigured || tokens.length === 0) return out;
  const messaging = getMessaging(firebaseApp());
  for (let i = 0; i < tokens.length; i += 500) {
    const batch = tokens.slice(i, i + 500);
    try {
      const res = await messaging.sendEachForMulticast({
        tokens: batch,
        data: { tag: msg.tag, url: APP_URL || "/" },
        webpush: {
          headers: { Urgency: "high", TTL: String(30 * 60) }, // an alert older than 30 minutes isn't worth delivering
          notification: {
            title: msg.title,
            body: msg.body,
            tag: msg.tag,
            icon: "/icons/icon-192.png",
            badge: "/icons/icon-192.png",
            requireInteraction: true,
          },
          ...(APP_URL ? { fcmOptions: { link: APP_URL } } : {}),
        },
      });
      res.responses.forEach((r, k) => {
        if (r.success) out.sent.push(batch[k]);
        else if (r.error && DEAD.has(r.error.code)) out.dead.push(batch[k]);
        else out.failed++;
      });
    } catch (err) {
      console.error("[fcm] send failed:", err instanceof Error ? err.message : err);
      out.failed += batch.length;
    }
  }
  return out;
}

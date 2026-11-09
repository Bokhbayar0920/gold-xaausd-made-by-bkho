/**
 * POST /api/cron/setup-alerts   (called every 2 minutes by the price relay's cron, relay/)
 * Authorization: Bearer <CRON_SECRET>
 * Body: { trades: [[unixMs, price], …] }   recent spot trades from the relay
 *
 * Runs the setup engine for every mode with the dashboard closed, on spot
 * prices, and alerts each new setup once (Telegram and Web Push, through
 * lib/server/alert-dispatch.ts, shared with the open dashboard so nothing is
 * sent twice). Only setups that triggered within their freshness window
 * (lib/alerts.ts isFreshTrigger) are announced.
 */
import { timingSafeEqual } from "node:crypto";
import { MIN_ALERT_RR, isFreshTrigger } from "@/lib/alerts";
import { DEFAULT_ALERT_LANG, dispatchSetupAlert, pushConfigured, telegramConfigured } from "@/lib/server/alert-dispatch";
import { computeBackgroundSetups } from "@/lib/server/signal-service";
import { parseTrades } from "@/lib/server/spot-basis";
import type { ActiveSetup } from "@/lib/signal/setups/types";

export const maxDuration = 60;

const SECRET = process.env.CRON_SECRET?.trim() ?? "";
const noStore = { "Cache-Control": "no-store" };
const fail = (code: string, error: string, status: number) => Response.json({ error, code }, { status, headers: noStore });

function authorized(request: Request): boolean {
  if (SECRET.length < 32) return false;
  const given = Buffer.from(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const want = Buffer.from(SECRET);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function POST(request: Request) {
  if (SECRET.length < 32) return fail("NOT_CONFIGURED", "CRON_SECRET is missing or shorter than 32 characters.", 503);
  if (!authorized(request)) return fail("UNAUTHORIZED", "Wrong or missing secret.", 401);
  if (!telegramConfigured && !pushConfigured) {
    return Response.json({ ok: true, skipped: "no alert channels configured" }, { headers: noStore });
  }

  const body = (await request.json().catch(() => null)) as { trades?: unknown } | null;
  const trades = parseTrades(body?.trades);
  if (!trades) return fail("BAD_REQUEST", "trades must be an array of [unixMs, price] pairs.", 400);

  const now = new Date();
  try {
    const { basis, states } = await computeBackgroundSetups(trades, now);
    if (!basis) {
      // No live spot (relay idle, market closed): levels would be in futures terms, so nothing is sent.
      return Response.json({ ok: true, skipped: "no spot price" }, { headers: noStore });
    }

    // The same setup can be active in two modes (15m is in scalp and day): alert it once.
    const fresh = new Map<string, ActiveSetup>();
    for (const state of Object.values(states)) {
      const s = state?.setup;
      if (s && s.levels.rewardToRisk >= MIN_ALERT_RR && isFreshTrigger(s, now.getTime())) fresh.set(s.id, s);
    }
    const results: Record<string, string> = {};
    for (const setup of fresh.values()) {
      results[setup.id] = (await dispatchSetupAlert(setup, "cron", DEFAULT_ALERT_LANG)).status;
    }
    return Response.json(
      {
        ok: true,
        basis: { delta: Math.round(basis.delta * 100) / 100, matched: basis.matched, spot: basis.spot },
        modes: Object.fromEntries(Object.entries(states).map(([m, s]) => [m, s?.status === "active" ? s.setup?.id : "wait"])),
        alerts: results,
      },
      { headers: noStore },
    );
  } catch (err) {
    console.error("[cron/setup-alerts]", err);
    return fail("FAILED", "The setup check failed. See the server log.", 502);
  }
}

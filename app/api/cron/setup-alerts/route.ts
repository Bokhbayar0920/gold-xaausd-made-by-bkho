/**
 * POST /api/cron/setup-alerts   (called every 2 minutes by the price relay's cron, relay/)
 * Authorization: Bearer <CRON_SECRET>
 * Body: { trades: [[unixMs, price], …] }   recent spot trades from the relay
 *
 * Runs both setup engines, Strict Trend and Active / Range, for every mode with the dashboard
 * closed, on the broker's real-time MT5 data priced with the live spread, and broadcasts each new
 * setup (every one running, not only the one the verdict shows; reward at least twice the risk;
 * a range setup's message carries its confidence score) once to every user with alerts on
 * (Telegram and FCM push, through lib/server/alert-dispatch.ts, shared with the owner's open
 * dashboard so nothing is sent twice). Only setups that triggered within the last few minutes
 * (lib/alerts.ts ALERT_WINDOW_MS) are announced. While the MT5 bridge is unreachable, setup
 * alerts pause: the backup data is about 10 minutes late.
 *
 * Each run also brings the public Strict Trend setup log up to date (lib/server/setup-recorder.ts).
 *
 * First, on the relay's prices, the users' saved trades (lib/server/user-trades.ts): a trade whose
 * stop or target the price reached is closed and its owner gets one Telegram alert. That part
 * runs even when the setup part can't.
 */
import { timingSafeEqual } from "node:crypto";
import { ALERT_WINDOW_MS, MIN_ALERT_RR, isFreshTrigger, triggerAgeMs } from "@/lib/alerts";
import { dispatchSetupAlert, fcmConfigured, telegramConfigured } from "@/lib/server/alert-dispatch";
import { maybeRecordSetups } from "@/lib/server/setup-recorder";
import { computeBackgroundSetups } from "@/lib/server/signal-service";
import { parseTrades } from "@/lib/server/spot-basis";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { checkTradeLevels, type TradeCheckResult } from "@/lib/server/user-trades";
import type { ActiveSetup } from "@/lib/signal/setups/types";
import { NO_STORE, readJson } from "@/lib/server/http";

export const maxDuration = 60;

const SECRET = process.env.CRON_SECRET?.trim() ?? "";
const noStore = NO_STORE;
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

  const body = (await readJson(request, 512 * 1024)) as { trades?: unknown } | null;
  const trades = parseTrades(body?.trades);
  if (!trades) return fail("BAD_REQUEST", "trades must be an array of [unixMs, price] pairs.", 400);

  const now = new Date();

  // Saved trades' stop and target. Its own failure is logged and reported, not fatal.
  let levels: TradeCheckResult | { error: string } | null = null;
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      levels = await checkTradeLevels(admin, trades, now.getTime());
    } catch (err) {
      console.error("[cron/setup-alerts] trade levels:", err);
      levels = { error: "The saved-trade check failed. See the server log." };
    }
  }

  // The public setup log (lib/server/setup-recorder.ts): recorded even when no alert channel is set up.
  const track = await maybeRecordSetups(now);

  if (!telegramConfigured && !fcmConfigured) {
    return Response.json({ ok: true, levels, track, skipped: "no alert channels configured" }, { headers: noStore });
  }
  try {
    const { source, reason, spread, spot, states, range } = await computeBackgroundSetups(now);
    if (source !== "mt5") {
      return Response.json(
        { ok: true, source, levels, skipped: `setup alerts paused: no real-time MT5 data (${reason ?? "the bridge is unreachable"})` },
        { headers: noStore },
      );
    }

    const results: Record<string, string> = {};
    const skipped: Record<string, string> = {};
    const nowMs = now.getTime();
    const min = (ms: number) => Math.round(ms / 60_000);
    /** The shared alert rules: reward at least twice the risk, triggered within the alert window. */
    const alertable = (id: string, rr: number, s: { tf: ActiveSetup["tf"]; triggeredAt: string }): boolean => {
      if (results[id] || skipped[id]) return false;
      if (rr < MIN_ALERT_RR) skipped[id] = `R:R ${rr} under ${MIN_ALERT_RR}`;
      else if (!isFreshTrigger(s, nowMs)) skipped[id] = `stale: ${min(triggerAgeMs(s, nowMs))} min after its trigger (window ${min(ALERT_WINDOW_MS)} min)`;
      else return true;
      return false;
    };

    // Every running STRICT TREND setup of every mode, not just the one each mode's verdict shows: a new
    // setup is alerted while an older one is still open. Active / Range setups are never alerted
    // (`range` is reported below as analysis only). The same setup can be active in two modes (15m is
    // in scalp and day): alert it once.
    const fresh = new Map<string, ActiveSetup>();
    for (const state of Object.values(states)) {
      for (const s of state?.active ?? (state?.setup ? [state.setup] : [])) {
        if (fresh.has(s.id)) continue;
        if (s.pattern === "range-bounce") continue; // never from a Strict Trend state; belt and braces
        if (alertable(s.id, s.levels.rewardToRisk, s)) fresh.set(s.id, s);
      }
    }
    for (const setup of fresh.values()) {
      results[setup.id] = (await dispatchSetupAlert(setup, "cron")).status;
    }

    // One line per run in the Vercel logs: what was sent and why anything else wasn't.
    console.info(JSON.stringify({ event: "setup-alerts.run", source, alerts: results, skipped }));
    return Response.json(
      {
        ok: true,
        source,
        spread,
        spot,
        modes: Object.fromEntries(Object.entries(states).map(([m, s]) => [m, s?.status === "active" ? s.setup?.id : "wait"])),
        // Active / Range: what that engine sees, for information only; never alerted.
        rangeModes: Object.fromEntries(Object.entries(range).map(([m, s]) => [m, s?.status === "active" ? s.setup?.id : "wait"])),
        alerts: results,
        skipped,
        levels,
        track,
      },
      { headers: noStore },
    );
  } catch (err) {
    console.error("[cron/setup-alerts]", err);
    return fail("FAILED", "The setup check failed. See the server log.", 502);
  }
}

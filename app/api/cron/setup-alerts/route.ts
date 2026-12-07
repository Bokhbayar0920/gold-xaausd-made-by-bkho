/**
 * POST /api/cron/setup-alerts   (called every 2 minutes by the price relay's cron, relay/)
 * Authorization: Bearer <CRON_SECRET>
 * Body: { trades: [[unixMs, price], …] }   recent spot trades from the relay
 *
 * Runs the live setup engine (lib/signal/live: all eight charts, locked Entry/SL/TP) with the dashboard
 * closed, on the broker's real-time MT5 data priced with the live spread, and broadcasts each new
 * locked setup (reward at least twice the risk, once per lock id tf:type:side:barTime) once to every user with alerts on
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
import { ALERT_WINDOW_MS, MIN_ALERT_RR } from "@/lib/alerts";
import { AlertLedger, isFreshLive, toLiveAlert } from "@/lib/live-alerts";
import { dispatchLiveAlert, fcmConfigured, telegramConfigured } from "@/lib/server/alert-dispatch";
import { maybeRecordSetups } from "@/lib/server/setup-recorder";
import { computeLiveSetups } from "@/lib/server/signal-service";
import { parseTrades } from "@/lib/server/spot-basis";
import { getSupabaseAdmin } from "@/lib/server/supabase-admin";
import { checkTradeLevels, type TradeCheckResult } from "@/lib/server/user-trades";
import { NO_STORE, readJson } from "@/lib/server/http";

export const maxDuration = 60;

/** Lock ids already handled by this server instance. */
const ledger = new AlertLedger();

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
    const { source, reason, spread, spot, live } = await computeLiveSetups(now);
    if (source !== "mt5" || !live) {
      return Response.json(
        { ok: true, source, levels, skipped: `setup alerts paused: no real-time MT5 data (${reason ?? "the bridge is unreachable"})` },
        { headers: noStore },
      );
    }

    const results: Record<string, string> = {};
    const skipped: Record<string, string> = {};
    const nowMs = now.getTime();
    const min = (ms: number) => Math.round(ms / 60_000);

    // Every locked BUY / SELL of the live engine, on all eight charts: reward at least twice the risk,
    // triggered within the alert window, and each lock id (tf:type:side:barTime) once. The ledger skips ids
    // this instance already handled; alert_log's primary key guards across instances.
    for (const s of live.setups) {
      if (s.direction === "WAIT" || !s.id) continue;
      const a = toLiveAlert(s);
      if (!a) skipped[s.id] = `R:R under ${MIN_ALERT_RR} or malformed levels`;
      else if (!isFreshLive(a, nowMs)) skipped[s.id] = `stale: ${min(nowMs - Date.parse(a.triggeredAt))} min after its trigger (window ${min(ALERT_WINDOW_MS)} min)`;
      else if (!ledger.firstTime(a.id)) skipped[s.id] = "already handled";
      else {
        const res = await dispatchLiveAlert(a, "cron");
        results[a.id] = res.status;
        if (res.status === "failed" || res.status === "no-database") ledger.forget(a.id); // retry next run
      }
    }

    console.info(JSON.stringify({ event: "setup-alerts.run", engine: "live", source, alerts: results, skipped }));
    return Response.json(
      {
        ok: true,
        source,
        engine: "live",
        spread,
        spot,
        charts: Object.fromEntries(live.setups.map((s) => [s.tf, s.direction === "WAIT" ? "wait" : s.id])),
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

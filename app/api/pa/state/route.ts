/**
 * GET /api/pa/state   Authorization: Bearer <owner's access token>
 * One snapshot of the R003 price-action monitor: live quote, the detector's 8-timeframe state, the Forward
 * Ledger. Data only; no order, no alert is sent from here (the monitor process publishes).
 */
import { PA_REGISTRY_ID, PA_SYSTEM } from "@/lib/signal/v2/pa/params";
import { NO_STORE } from "@/lib/server/http";
import { requireOwner } from "@/lib/server/pa-access";
import { readPaLedger } from "@/lib/server/pa-ledger";
import { getPaMonitor, paFeedConfigured } from "@/lib/server/pa-monitor";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const h = getPaMonitor();
  return Response.json(
    {
      system: PA_SYSTEM,
      registryId: PA_REGISTRY_ID,
      evidence: "UNTESTED",
      configured: paFeedConfigured,
      live: h?.feed.live ?? false,
      downReason: h?.feed.downReason ?? (paFeedConfigured ? "starting" : "MT5 bridge not configured"),
      tick: h?.feed.tick ?? null,
      state: h?.monitor.state ?? null,
      ledger: readPaLedger(),
    },
    { headers: NO_STORE },
  );
}

/**
 * GET /api/pa/stream   Authorization: Bearer <owner's access token>   (Server-Sent Events)
 *
 * The live view's feed: `tick` whenever the quote changes (checked every 100 ms), `state` when the detector's
 * answer changes, `chart` (last M5 bars) and `ledger` a few seconds apart. Data only. The connection is capped at
 * 55 seconds (like the other 60 s routes); the page reconnects on its own, so 100 ms is a refresh rate, not a latency guarantee.
 */
import { NO_STORE } from "@/lib/server/http";
import { requireOwner } from "@/lib/server/pa-access";
import { readPaLedger } from "@/lib/server/pa-ledger";
import { getPaMonitor } from "@/lib/server/pa-monitor";
import { PA } from "@/lib/signal/v2/pa/params";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const h = getPaMonitor();
  if (!h) return Response.json({ error: "The MT5 bridge isn't set up (MT5_BRIDGE_URL, MT5_BRIDGE_SECRET).", code: "NOT_CONFIGURED" }, { status: 503, headers: NO_STORE });

  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    start(controller) {
      let lastTick = "";
      let lastEvals = -1;
      let lastLive: boolean | null = null;
      let lastAux = 0;
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const endAt = Date.now() + 55_000;
      const pass = () => {
        h.lastUse = Date.now();
        const f = h.feed;
        if (f.live !== lastLive) {
          lastLive = f.live;
          send("link", { live: f.live, downReason: f.downReason });
        }
        const t = f.tick;
        const key = t ? `${t.bid}|${t.ask}|${t.time}` : "";
        if (key !== lastTick) {
          lastTick = key;
          send("tick", t);
        }
        if (h.monitor.evals !== lastEvals && h.monitor.state) {
          lastEvals = h.monitor.evals;
          send("state", h.monitor.state);
        }
        if (Date.now() - lastAux >= 3000) {
          lastAux = Date.now();
          send("chart", { tf: "M5", candles: f.bars.M5.slice(-300) });
          send("ledger", readPaLedger());
        }
        if (Date.now() >= endAt) {
          clearInterval(timer);
          closed = true;
          try {
            controller.close();
          } catch {}
        }
      };
      pass();
      timer = setInterval(pass, PA.REFRESH_MS);
      request.signal.addEventListener("abort", () => {
        clearInterval(timer);
        closed = true;
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(stream, { headers: { ...NO_STORE, "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" } });
}

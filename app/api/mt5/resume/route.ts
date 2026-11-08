/**
 * POST /api/mt5/resume: lift the emergency-stop pause so new orders can be sent
 * again. Owner only; Bearer auth, so a cross-site page can't trigger it.
 */
import type { ResumeResponse } from "@/lib/mt5-api";
import { bridgeFailure, noStore, requireTrader } from "@/lib/server/desk";
import { resumeTrading } from "@/lib/server/mt5-bridge";

export async function POST(request: Request) {
  const gate = await requireTrader(request);
  if ("response" in gate) return gate.response;
  try {
    const r = await resumeTrading();
    console.info(JSON.stringify({ event: "desk.resume", user: gate.user.id, at: new Date().toISOString() }));
    return Response.json({ halt: r.halt } satisfies ResumeResponse, { headers: noStore });
  } catch (err) {
    return bridgeFailure(err, "mt5/resume");
  }
}

import { historicalFrame, loadHistoricalReplay, type HistoricalReplayData } from "@/research/src/historical-replay-view.mts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let verified: HistoricalReplayData | null = null;
const headers = { "Cache-Control": "no-store" };

export function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("step");
  if (raw === null || !/^(0|[1-9]\d{0,2})$/.test(raw)) return Response.json({ error: "Invalid replay step" }, { status: 400, headers });
  try {
    verified ??= loadHistoricalReplay();
    return Response.json(historicalFrame(verified, Number(raw)), { headers });
  } catch {
    // Never disclose a file path, source bytes, or partial snapshot on a failed guard/provenance check.
    return Response.json({ error: "Verified development replay unavailable" }, { status: 503, headers });
  }
}

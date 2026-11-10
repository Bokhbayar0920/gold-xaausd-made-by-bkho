/**
 * POST /api/mt5/execute: another name for POST /api/trade (same handler, same module).
 *
 * Buy/Sell from the dashboard goes to the MT5 bridge (MT5_BRIDGE_URL: the home PC or the
 * VPS) with the secret token attached on the server. It deliberately isn't a raw
 * "open a position" pass-through: like /api/trade it trades only the active setup, with its
 * stop loss and take profit, after a preview, within the lot cap, the daily-loss limit and
 * the kill-switch pause, and a retry can't open it twice. See app/api/trade/route.ts.
 */
// Segment config must be written here: Next reads it statically, not through a re-export.
export const maxDuration = 30;
export { POST } from "../../trade/route";

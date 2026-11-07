/**
 * Spot gold trades from Sunday evening to Friday evening (UTC). These are
 * the winter hours (Sun 23:00 to Fri 22:00); during US daylight time
 * both ends move an hour earlier. Good enough to explain a silent feed.
 */
export function isGoldMarketOpen(date: Date): boolean {
  const day = date.getUTCDay();
  const hour = date.getUTCHours();
  if (day === 6) return false;
  if (day === 0) return hour >= 23;
  if (day === 5) return hour < 22;
  return true;
}

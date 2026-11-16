/**
 * Trading sessions in their own time zones, with daylight saving handled by the runtime's IANA
 * time-zone data (Intl.DateTimeFormat), not by fixed UTC hours. All candle times in this app are
 * UTC seconds: the MT5 bridge converts broker server time to UTC (mt5_bridge/main.py, learned
 * offset; bars older than the broker's last DST switch are an hour off, so session logic should
 * only be trusted for recent days), Yahoo's are UTC already.
 */

export interface SessionWindow {
  timeZone: string;
  /** "HH:MM" local time, inclusive. */
  start: string;
  /** "HH:MM" local time, exclusive. Earlier than start = the window crosses local midnight. */
  end: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Local date ("YYYY-MM-DD") and minutes after local midnight of a UTC instant in a time zone. */
export function localParts(utcSec: number, timeZone: string): { date: string; minutes: number } {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(utcSec * 1000)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** Whether a UTC instant is inside the session window (local time). */
export function inSession(utcSec: number, w: SessionWindow): boolean {
  const { minutes } = localParts(utcSec, w.timeZone);
  const s = toMinutes(w.start);
  const e = toMinutes(w.end);
  return s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

/**
 * A bar belongs to a session if it lies wholly inside it: its open is inside and its last minute
 * is inside (a 15-minute bar opening at 06:50 isn't counted in a range ending at 07:00).
 */
export function barInSession(barSec: number, periodSec: number, w: SessionWindow): boolean {
  return inSession(barSec, w) && inSession(barSec + periodSec - 60, w);
}

/** The session's "day" for a bar: the local date in the session's time zone (shifted for windows crossing midnight). */
export function sessionDay(utcSec: number, w: SessionWindow): string {
  const { date, minutes } = localParts(utcSec, w.timeZone);
  const s = toMinutes(w.start);
  const e = toMinutes(w.end);
  if (s > e && minutes >= s) {
    // Belongs to the next local day's session.
    return localParts(utcSec + 86400, w.timeZone).date;
  }
  return date;
}

/** Which trading session an instant falls in, for the backtest's "by session" breakdown (UTC). */
export function sessionLabel(utcSec: number): "asia" | "london" | "overlap" | "new-york" | "off" {
  const london = inSession(utcSec, { timeZone: "Europe/London", start: "08:00", end: "16:30" });
  const ny = inSession(utcSec, { timeZone: "America/New_York", start: "08:00", end: "17:00" });
  if (london && ny) return "overlap";
  if (london) return "london";
  if (ny) return "new-york";
  if (inSession(utcSec, { timeZone: "Asia/Tokyo", start: "08:00", end: "16:00" })) return "asia";
  return "off";
}

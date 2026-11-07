/**
 * Scheduled US releases that move gold. Dates are New York time and are
 * converted to UTC (with daylight saving) at runtime.
 *
 * Sources (checked 6 Nov 2026):
 *   FOMC: federalreserve.gov/monetarypolicy/fomccalendars.htm
 *   Payrolls: bls.gov/schedule/2026/home.htm
 * Aug 7 and Dec 4 payrolls weren't confirmed on bls.gov at the time and
 * follow the usual first-Friday pattern. Extend this list each year, or
 * replace it with the BLS calendar feed (bls.gov/schedule/news_release/bls.ics).
 */

export interface ScheduledEvent {
  name: string;
  time: string; // ISO UTC
  /** 0–1: how much the release inflates risk for a position held through it. */
  riskWeight: number;
}

const PAYROLLS_2026 = [
  "2026-01-09", "2026-02-11", "2026-03-06", "2026-04-03", "2026-05-08", "2026-06-05",
  "2026-07-02", "2026-08-07", "2026-09-04", "2026-10-02", "2026-11-06", "2026-12-04",
];

/** Second day of each meeting, when the decision is published. */
const FOMC_DECISIONS_2026 = [
  "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17",
  "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
];

/** UTC instant of a New York wall-clock time, handling EST/EDT. */
export function newYorkToUtc(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  for (const offset of [5, 4]) {
    const candidate = new Date(Date.UTC(y, m - 1, d, hh + offset, mm));
    const nyHour = Number(
      new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(
        candidate,
      ),
    );
    if (nyHour === hh) return candidate;
  }
  return new Date(Date.UTC(y, m - 1, d, hh + 5, mm));
}

const EVENTS: ScheduledEvent[] = [
  ...PAYROLLS_2026.map((d) => ({
    name: "US nonfarm payrolls",
    time: newYorkToUtc(d, "08:30").toISOString(),
    riskWeight: 0.75,
  })),
  ...FOMC_DECISIONS_2026.map((d) => ({
    name: "Fed rate decision",
    time: newYorkToUtc(d, "14:00").toISOString(),
    riskWeight: 0.9,
  })),
].sort((a, b) => a.time.localeCompare(b.time));

/**
 * The next release still ahead of `now`. Events stay "current" for 30
 * minutes after release, while the move is still settling.
 */
export function nextScheduledEvent(now: Date): ScheduledEvent | null {
  const cutoff = now.getTime() - 30 * 60_000;
  return EVENTS.find((e) => Date.parse(e.time) >= cutoff) ?? null;
}

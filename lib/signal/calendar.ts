/**
 * Scheduled US releases that move gold. Dates are New York time and are
 * converted to UTC (with daylight saving) at runtime.
 *
 * Sources (checked 6 Nov 2026; CPI and the 2027 dates checked 8 Nov 2026):
 *   FOMC: federalreserve.gov/monetarypolicy/fomccalendars.htm
 *   Payrolls: bls.gov/schedule/2026/home.htm, bls.gov/schedule/news_release/empsit.htm (2027)
 *   CPI: bls.gov/schedule/news_release/cpi.htm (lists Nov 2026 onward)
 * The Aug 7, 2026 payrolls date wasn't confirmed on bls.gov at the time and
 * follows the usual first-Friday pattern. The lists run to the end of 2027:
 * extend them each year, or replace them with the BLS calendar feed
 * (bls.gov/schedule/news_release/bls.ics).
 */

export interface ScheduledEvent {
  name: string;
  time: string; // ISO UTC
  /** 0–1: how much the release inflates risk for a position held through it. */
  riskWeight: number;
}

const PAYROLLS = [
  "2026-01-09", "2026-02-11", "2026-03-06", "2026-04-03", "2026-05-08", "2026-06-05",
  "2026-07-02", "2026-08-07", "2026-09-04", "2026-10-02", "2026-11-06", "2026-12-04",
  "2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04",
  "2027-07-02", "2027-08-06", "2027-09-03", "2027-10-08", "2027-11-05", "2027-12-03",
];

/** Second day of each meeting, when the decision is published. */
const FOMC_DECISIONS = [
  "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17",
  "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
  // 2027: tentative until confirmed at the meeting before each one.
  "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09",
  "2027-07-28", "2027-09-15", "2027-10-27", "2027-12-08",
];

/** Consumer Price Index releases, 08:30 New York. */
const CPI_RELEASES = [
  "2026-11-10", "2026-12-10",
  "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10",
  "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10",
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
  ...PAYROLLS.map((d) => ({
    name: "US nonfarm payrolls",
    time: newYorkToUtc(d, "08:30").toISOString(),
    riskWeight: 0.75,
  })),
  ...CPI_RELEASES.map((d) => ({
    name: "US CPI inflation",
    time: newYorkToUtc(d, "08:30").toISOString(),
    riskWeight: 0.8,
  })),
  ...FOMC_DECISIONS.map((d) => ({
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

/**
 * The high-impact release (CPI, FOMC, nonfarm payrolls: every event on this calendar) whose window
 * contains `atMs`: from `beforeMin` minutes before it to `afterMin` minutes after. Null when none.
 */
export function releaseWindowAt(atMs: number, beforeMin: number, afterMin: number): ScheduledEvent | null {
  return EVENTS.find((e) => {
    const t = Date.parse(e.time);
    return atMs >= t - beforeMin * 60_000 && atMs <= t + afterMin * 60_000;
  }) ?? null;
}

/** Every release from 30 minutes ago up to `horizonMs` ahead, soonest first. */
export function upcomingEvents(now: Date, horizonMs: number): ScheduledEvent[] {
  const from = now.getTime() - 30 * 60_000;
  const to = now.getTime() + horizonMs;
  return EVENTS.filter((e) => {
    const t = Date.parse(e.time);
    return t >= from && t <= to;
  });
}

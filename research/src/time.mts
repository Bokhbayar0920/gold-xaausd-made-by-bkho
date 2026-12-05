// Broker server clock -> UTC, for HISTORICAL bars (research only).
//
// MT5 stamps bars with the broker's server clock, as if it were UTC. The offset is not constant: the server
// is UTC+2 in winter and UTC+3 in summer. research/tools/audit_data.py measured WHICH calendar drives the
// switch from the data itself (the weekly open must be 22:00 UTC while the US is on DST, 23:00 UTC otherwise):
//   - through 2020-03 the server followed the US DST dates (2nd Sunday of March .. 1st Sunday of November),
//   - from 2020-10 on it follows the EU dates (last Sunday of March .. last Sunday of October).
// Between April and October both calendars say "summer", so any switch day inside that stretch converts
// identically; 2020-07-01 is used. This model matches 869 of 872 weekly opens (99.7%); a constant +2 matches 36.6%.
// Three weeks stay unexplained (2012-03-12, 2012-03-19, 2026-03-09): see docs/research/phase-01-report.md.
//
// This is NOT what the production bridge does: it subtracts one learned CURRENT offset from every bar
// (mt5_bridge/main.py), which is exact for the newest bars and wrong by one hour for bars across a switch.

const DAY_MS = 86_400_000;

const sundayOnOrAfter = (y: number, m0: number, d: number) => {
  const t = Date.UTC(y, m0, d);
  return t + ((7 - new Date(t).getUTCDay()) % 7) * DAY_MS;
};
/** nth Sunday of month `m` (1-12). */
const nthSunday = (y: number, m: number, n: number) => sundayOnOrAfter(y, m - 1, 1) + (n - 1) * 7 * DAY_MS;
/** Last Sunday of month `m` (1-12). */
const lastSunday = (y: number, m: number) => {
  const last = Date.UTC(y, m, 0); // day 0 of the next month = last day of month m
  return last - new Date(last).getUTCDay() * DAY_MS;
};

export const CALENDAR_SWITCH_MS = Date.UTC(2020, 6, 1);

/** Hours the server clock is ahead of UTC at a server-stamped instant (epoch seconds): 3 in summer, 2 in winter. */
export function serverOffsetHours(serverEpochSec: number): 2 | 3 {
  const day = Math.floor((serverEpochSec * 1000) / DAY_MS) * DAY_MS;
  const y = new Date(day).getUTCFullYear();
  const summer = day < CALENDAR_SWITCH_MS ? day >= nthSunday(y, 3, 2) && day < nthSunday(y, 11, 1) : day >= lastSunday(y, 3) && day < lastSunday(y, 10);
  return summer ? 3 : 2;
}

export const serverToUtc = (serverEpochSec: number) => serverEpochSec - serverOffsetHours(serverEpochSec) * 3600;

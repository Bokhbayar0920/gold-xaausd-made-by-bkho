// Independent validation of the server-clock -> UTC model (research/src/time.mts), and the three weeks it cannot explain.
//   1. Weekly-open test: the market reopens Sunday 22:00 UTC while the US is on DST and 23:00 UTC otherwise. Applied to
//      every weekly open of 17 years of H1 bars.
//   2. For each exception: the weekly structure (weekly open, Friday close, the daily break of each weekday) of the
//      week and its neighbours, so the cause can be read off the data rather than guessed.
//   3. A second, UTC-anchored check on M5 bars (2026): a volume step that is fixed in UTC must move by exactly the
//      model's offset change from one week to the next.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/src/tz-validation.mts
import { readFileSync } from "node:fs";
import { writeReport } from "./meta.mts";
import { serverOffsetHours } from "./time.mts";

const DAY = 86_400_000;
const raw = (n: string) => (JSON.parse(readFileSync(new URL(`../data/raw/${n}.json`, import.meta.url), "utf8")) as { rows: number[][] }).rows;
const nthSunday = (y: number, m: number, n: number) => {
  const t = Date.UTC(y, m - 1, 1);
  return t + ((7 - new Date(t).getUTCDay()) % 7) * DAY + (n - 1) * 7 * DAY;
};
const lastSunday = (y: number, m: number) => {
  const l = Date.UTC(y, m, 0);
  return l - new Date(l).getUTCDay() * DAY;
};
const usDst = (ms: number) => {
  const y = new Date(ms).getUTCFullYear();
  return ms >= nthSunday(y, 3, 2) + 7 * 3600_000 && ms < nthSunday(y, 11, 1) + 6 * 3600_000;
};
const euDst = (ms: number) => {
  const y = new Date(ms).getUTCFullYear();
  return ms >= lastSunday(y, 3) + 1 * 3600_000 && ms < lastSunday(y, 10) + 1 * 3600_000;
};
const stamp = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");

const h1 = raw("H1");
const regimes: Record<string, { opens: number; matched: number }> = {};
const exceptions: { weekOpenServer: string; observedUtc: string; expectedUtcHour: number; regime: string }[] = [];
let opens = 0;
let matched = 0;
let notSunday = 0;
for (let i = 1; i < h1.length; i++) {
  if (h1[i][0] - h1[i - 1][0] < 30 * 3600) continue;
  const utc = h1[i][0] - serverOffsetHours(h1[i][0]) * 3600;
  const d = new Date(utc * 1000);
  if (d.getUTCDay() !== 0) {
    notSunday++;
    continue;
  }
  const expected = usDst(utc * 1000) ? 22 : 23;
  const regime = `${usDst(utc * 1000) ? "US-DST" : "US-std"}/${euDst(utc * 1000) ? "EU-DST" : "EU-std"}`;
  const ok = d.getUTCHours() === expected && d.getUTCMinutes() === 0;
  opens++;
  (regimes[regime] ??= { opens: 0, matched: 0 }).opens++;
  if (ok) {
    matched++;
    regimes[regime].matched++;
  } else exceptions.push({ weekOpenServer: stamp(h1[i][0]), observedUtc: stamp(utc), expectedUtcHour: expected, regime });
}

/** For a Monday (server date) list the first bar of the week, the previous Friday's last bar and each weekday's daily break. */
function weekStructure(mondayIso: string) {
  const s = Date.parse(`${mondayIso}T00:00:00Z`) / 1000;
  const t = h1.map((r) => r[0]).filter((x) => x >= s - 3 * 86400 && x < s + 5 * 86400);
  const gaps: string[] = [];
  for (let i = 1; i < t.length; i++) {
    const g = (t[i] - t[i - 1]) / 3600 - 1;
    if (g >= 1) gaps.push(`${stamp(t[i - 1]).slice(5)} -> ${stamp(t[i]).slice(11)} (${g}h without bars)`);
  }
  return gaps;
}
const exceptionWeeks = ["2012-03-12", "2012-03-19", "2026-03-09"];
const neighbours: Record<string, string[]> = {
  "2012-03-12": ["2012-03-05", "2012-03-12", "2012-03-19", "2012-03-26"],
  "2012-03-19": ["2012-03-05", "2012-03-12", "2012-03-19", "2012-03-26"],
  "2026-03-09": ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"],
};
const structures: Record<string, Record<string, string[]>> = {};
for (const w of ["2012-03-12", "2026-03-09"]) structures[w] = Object.fromEntries(neighbours[w].map((n) => [n, weekStructure(n)]));

// UTC-anchored check on M5: where the weekly-average volume step (07:00-12:00 server) sits, week by week.
const m5 = raw("M5");
const weeks = new Map<number, number[][]>();
for (const r of m5) {
  const d = new Date(r[0] * 1000);
  if (d.getUTCDay() < 1 || d.getUTCDay() > 4) continue;
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const w = weeks.get(monday) ?? new Array(288).fill(0).map(() => [0, 0]);
  const s = d.getUTCHours() * 12 + Math.floor(d.getUTCMinutes() / 5);
  w[s][0] += r[5];
  w[s][1]++;
  weeks.set(monday, w);
}
const anchor: { weekMonday: string; stepAtServer: string; stepHour: number; modelOffsetHours: number }[] = [];
for (const [monday, w] of [...weeks].sort((a, b) => a[0] - b[0])) {
  const key = new Date(monday).toISOString().slice(0, 10);
  if (key < "2026-02-16" || key > "2026-04-13") continue;
  const v = w.map((x) => (x[1] ? x[0] / x[1] : 0));
  let best = -Infinity;
  let at = 0;
  for (let s = 84; s <= 144; s++) {
    let a = 0;
    let b = 0;
    for (let i = 0; i < 6; i++) {
      a += v[s + i];
      b += v[s - 1 - i];
    }
    if ((a - b) / 6 > best) {
      best = (a - b) / 6;
      at = s;
    }
  }
  anchor.push({ weekMonday: key, stepAtServer: `${String(Math.floor(at / 12)).padStart(2, "0")}:${String((at % 12) * 5).padStart(2, "0")}`, stepHour: at / 12, modelOffsetHours: serverOffsetHours(monday / 1000 + 2 * 86400) });
}

writeReport("timezone-validation.json", {
  weeklyOpenTest: {
    rule: "first H1 bar after a gap of 30 h or more, on a Sunday in UTC, must open at 22:00 UTC while the US is on DST and 23:00 UTC otherwise",
    weeklyOpens: opens,
    matched,
    matchedPct: Math.round((matched / opens) * 1000) / 10,
    opensNotOnASundayInUtc: notSunday,
    byRegime: regimes,
    exceptions,
  },
  exceptionWeeks: exceptionWeeks.map((w) => ({ week: w })),
  weekStructureLines: structures,
  utcAnchoredCheck: {
    method: "weekly-average M5 tick volume, Mon-Thu; the largest 30-minute step between 07:00 and 12:00 server time. The feature is fixed in UTC, so across weeks its server time must move exactly when the model's offset moves.",
    weeks: anchor,
  },
});
console.log(`weekly opens ${matched}/${opens}; exceptions: ${exceptions.map((e) => e.weekOpenServer).join(", ")}`);

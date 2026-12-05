"""Phase 01 data-quality audit of the raw MT5 history in research/data/raw (read-only analysis).

    python -I research/tools/audit_data.py

Nothing here repairs, fills or de-duplicates data; it only measures and reports. Output:
research/reports/data-audit.json (machine-readable) and a printed summary.

Time convention: every timestamp in the raw files is the broker SERVER clock stamped as epoch seconds.
`utc = server - offset` where the offset is MEASURED here (weekly-open structure and the live fetch), never assumed.
"""
import csv
import datetime as dt
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "reports"
PERIOD = {"M1": 60, "M5": 300, "M15": 900, "M30": 1800, "H1": 3600, "H4": 14400, "D1": 86400, "W1": 604800}
UTC = dt.UTC


def stamp(t: int) -> str:
    return dt.datetime.fromtimestamp(int(t), UTC).strftime("%Y-%m-%d %H:%M")


def load(tf: str):
    d = json.loads((RAW / f"{tf}.json").read_text())
    a = np.array(d["rows"], dtype=np.float64)
    return d["meta"], a  # cols: t,o,h,l,c,tickvol,spread,realvol


def us_dst(year: int):
    """US DST window (2nd Sun Mar 07:00 UTC .. 1st Sun Nov 06:00 UTC), used ONLY to compare a measured pattern to it."""
    def nth_sunday(y, m, n):
        d = dt.date(y, m, 1)
        d += dt.timedelta(days=(6 - d.weekday()) % 7)
        return d + dt.timedelta(weeks=n - 1)
    return nth_sunday(year, 3, 2), nth_sunday(year, 11, 1)


def _nth_sunday(y: int, m: int, n: int) -> dt.date:
    d = dt.date(y, m, 1)
    d += dt.timedelta(days=(6 - d.weekday()) % 7)
    return d + dt.timedelta(weeks=n - 1)


def _last_sunday(y: int, m: int) -> dt.date:
    d = dt.date(y + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1)
    return d - dt.timedelta(days=(d.weekday() + 1) % 7)


# EVIDENCE-DERIVED switch of the broker's DST calendar (see timezone_model_check): on or before 2020-03 the server
# clock changed on US dates, from 2020-10 on it changes on EU dates. Anywhere in between (Apr-Oct) both calendars say
# "summer", so the exact switch day cannot change a conversion; 2020-07-01 is used.
CALENDAR_SWITCH = dt.date(2020, 7, 1)


def server_offset_hours(server_epoch: int) -> int:
    """UTC offset of the broker server clock at a given server-stamped epoch: +3 in summer, +2 in winter."""
    d = dt.datetime.fromtimestamp(int(server_epoch), UTC)
    day = d.date()
    y = day.year
    if day < CALENDAR_SWITCH:
        summer = _nth_sunday(y, 3, 2) <= day < _nth_sunday(y, 11, 1)  # US rule (approximation: ignores the 02:00 hour of the switch day)
    else:
        summer = _last_sunday(y, 3) <= day < _last_sunday(y, 10)  # EU rule
    return 3 if summer else 2


def timezone_model_check(a: np.ndarray) -> dict:
    """Convert H1 server stamps to UTC with server_offset_hours and test the one structural fact that does not depend on
    the broker: the weekly open is 18:00 US-Eastern, i.e. 22:00 UTC while the US is on DST and 23:00 UTC otherwise."""
    t = a[:, 0].astype(np.int64)
    good = bad = 0
    bad_examples = []
    by_year = defaultdict(lambda: [0, 0])
    const_good = const_bad = 0
    for i in np.where(np.diff(t) >= 36 * 3600)[0]:
        srv = int(t[i + 1])
        utc = srv - server_offset_hours(srv) * 3600
        u = dt.datetime.fromtimestamp(utc, UTC)
        day = u.date()
        us_summer = _nth_sunday(day.year, 3, 2) <= day < _nth_sunday(day.year, 11, 1)
        want = 22 if us_summer else 23
        # Sunday ~22/23 UTC, or Monday when the first bar is later than the nominal open (holiday weeks) -> only the
        # nominal-open weeks are scored: weekday Sunday and minute 0.
        if u.weekday() == 6:
            ok = u.hour == want
            good += ok
            bad += not ok
            by_year[day.year][0 if ok else 1] += 1
            if not ok and len(bad_examples) < 8:
                bad_examples.append({"openServer": stamp(srv), "openUtc(model)": stamp(utc), "expectedUtcHour": want})
        # naive alternative: one constant +2 offset for every bar (what a 'current offset' conversion does)
        uc = dt.datetime.fromtimestamp(srv - 2 * 3600, UTC)
        if uc.weekday() == 6:
            sm = _nth_sunday(uc.year, 3, 2) <= uc.date() < _nth_sunday(uc.year, 11, 1)
            const_good += uc.hour == (22 if sm else 23)
            const_bad += uc.hour != (22 if sm else 23)
    return {
        "criterion": "weekly open (first bar after a >=36h gap, falling on a Sunday in UTC) must be 22:00 UTC in US-DST weeks and 23:00 UTC otherwise",
        "calendarSwitchUsed": CALENDAR_SWITCH.isoformat(),
        "modelMatches": good,
        "modelMisses": bad,
        "modelMatchPct": round(100 * good / max(1, good + bad), 1),
        "misses": bad_examples,
        "byYear(match,miss)": {y: v for y, v in sorted(by_year.items())},
        "constantPlus2Offset": {"matches": const_good, "misses": const_bad, "matchPct": round(100 * const_good / max(1, const_good + const_bad), 1)},
    }


def structure(tf: str, a: np.ndarray) -> dict:
    t = a[:, 0].astype(np.int64)
    p = PERIOD[tf]
    dif = np.diff(t)
    out = {
        "rows": int(len(t)),
        "firstServer": stamp(t[0]),
        "lastServer": stamp(t[-1]),
        "spanDays": round(float((t[-1] - t[0]) / 86400), 1),
        "duplicateTimestamps": int((dif == 0).sum()),
        "outOfOrder": int((dif < 0).sum()),
    }
    if tf not in ("W1",):
        out["misalignedToPeriod"] = int((t % p != 0).sum()) if tf not in ("H4", "D1") else None
    o, h, l, c = a[:, 1], a[:, 2], a[:, 3], a[:, 4]
    out["ohlcViolations"] = {
        "highBelowOpenOrClose": int((h < np.maximum(o, c) - 1e-9).sum()),
        "lowAboveOpenOrClose": int((l > np.minimum(o, c) + 1e-9).sum()),
        "nonPositive": int((a[:, 1:5] <= 0).any(axis=1).sum()),
        "nanOrInf": int((~np.isfinite(a)).any(axis=1).sum()),
        "zeroRange": int((h == l).sum()),
        "zeroTickVolume": int((a[:, 5] == 0).sum()),
    }
    # extreme bar-to-bar close jumps (data glitches), in % of price
    r = np.abs(np.diff(c)) / c[:-1] * 100
    out["largestCloseToCloseMovePct"] = [round(float(x), 3) for x in np.sort(r)[-5:][::-1]]
    out["largestBarRangePct"] = [round(float(x), 3) for x in np.sort((h - l) / c * 100)[-5:][::-1]]
    return out


def gaps(tf: str, a: np.ndarray) -> dict:
    """Group every gap bigger than one period by (size class). Calendar closures are classified by the MEASURED
    weekday/hour in server time; anything shorter than a day that is not the recurring daily break is 'intra-session'."""
    t = a[:, 0].astype(np.int64)
    p = PERIOD[tf]
    dif = np.diff(t)
    idx = np.where(dif > p)[0]
    classes = Counter()
    samples = defaultdict(list)
    start_hour = Counter()  # server hour at which each short gap starts (to see the recurring daily break)
    missing_bars_intra = 0
    for i in idx:
        g = int(dif[i])
        start = dt.datetime.fromtimestamp(int(t[i]), UTC)
        if g >= 2 * 86400 - 3600 * 3:
            cls = "multi-day (weekend/holiday)"
        elif g >= 20 * 3600:
            cls = "~1 day"
        elif tf in ("D1", "W1", "H4") and g <= 2 * p:
            cls = "short"
        else:
            cls = "intraday"
            start_hour[start.hour] += 1
        classes[cls] += 1
        if len(samples[cls]) < 5:
            samples[cls].append({"afterBar": stamp(t[i]), "nextBar": stamp(t[i + 1]), "gapMinutes": g // 60})
        if cls == "intraday":
            missing_bars_intra += g // p - 1
    return {
        "gapCountsByClass": dict(classes),
        "samples": dict(samples),
        "intradayGapStartHourServer": dict(sorted(start_hour.items())),
        "approxMissingBarsInIntradayGaps": int(missing_bars_intra),
    }


def weekly_open(a: np.ndarray, tf: str) -> list:
    """First bar after every multi-day gap = the weekly open. Its server weekday/hour moves by one hour when the broker
    clock follows US DST; that is how the server-to-UTC offset can be measured for the past without an external source."""
    t = a[:, 0].astype(np.int64)
    dif = np.diff(t)
    res = []
    for i in np.where(dif >= 36 * 3600)[0]:
        d = dt.datetime.fromtimestamp(int(t[i + 1]), UTC)
        res.append((d.isoformat(timespec="minutes"), d.weekday(), d.hour, d.minute))
    return res


def timezone_report(opens: list) -> dict:
    by_year = defaultdict(lambda: defaultdict(list))
    for iso, wd, h, m in opens:
        by_year[iso[:4]][f"{wd}:{h:02d}:{m:02d}"].append(iso[:10])
    # classify each weekly open as 'winter-like' or 'summer-like' by its server hour, then compare to US DST windows
    hours = Counter((wd, h) for _, wd, h, _ in opens)
    rows = []
    for iso, wd, h, m in opens:
        rows.append({"openServer": iso, "hour": h, "weekday": wd})
    return {"weeklyOpenWeekdayHourCounts": {f"{wd}:{h:02d}": n for (wd, h), n in sorted(hours.items())}, "sampleCount": len(opens)}


def dst_shift_check(opens: list) -> dict:
    """For each weekly open compute whether it matches US-DST 'summer' (earlier server clock hour) or 'winter', then
    count disagreements with the US DST calendar. A broker on 'NY close' time shifts exactly with US DST."""
    # The mode hour per regime
    summer_hours, winter_hours = Counter(), Counter()
    for iso, wd, h, m in opens:
        d = dt.date.fromisoformat(iso[:10])
        s, e = us_dst(d.year)
        (summer_hours if s <= d < e else winter_hours)[(wd, h)] += 1
    mode = lambda c: c.most_common(1)[0][0] if c else None
    ms, mw = mode(summer_hours), mode(winter_hours)
    mismatch = 0
    detail = []
    for iso, wd, h, m in opens:
        d = dt.date.fromisoformat(iso[:10])
        s, e = us_dst(d.year)
        want = ms if s <= d < e else mw
        if (wd, h) != want:
            mismatch += 1
            if len(detail) < 12:
                detail.append({"openServer": iso, "got": f"wd{wd} {h:02d}h", "expected": f"wd{want[0]} {want[1]:02d}h"})
    return {
        "summerRegimeTopOpen(weekday,hour)": ms,
        "winterRegimeTopOpen(weekday,hour)": mw,
        "weeklyOpensChecked": len(opens),
        "disagreeWithUsDstCalendar": mismatch,
        "examples": detail,
    }


def spread_report(tf: str, a: np.ndarray, point: float) -> dict:
    s = a[:, 6]
    t = a[:, 0].astype(np.int64)
    hours = np.array([dt.datetime.fromtimestamp(int(x), UTC).hour for x in t[:: max(1, len(t) // 60000)]])
    ss = s[:: max(1, len(t) // 60000)]
    by_hour = {int(h): round(float(np.median(ss[hours == h])) * point, 3) for h in range(24) if (hours == h).any()}
    years = np.array([dt.datetime.fromtimestamp(int(x), UTC).year for x in t])
    by_year = {int(y): {"medianUsd": round(float(np.median(s[years == y])) * point, 3), "p95Usd": round(float(np.percentile(s[years == y], 95)) * point, 3), "bars": int((years == y).sum())} for y in np.unique(years)}
    return {
        "units": "MT5 'spread' field in POINTS; USD = points * point (point=%s)" % point,
        "zeroSpreadBars": int((s == 0).sum()),
        "zeroSpreadPct": round(float((s == 0).mean() * 100), 2),
        "minUsd": round(float(s.min()) * point, 3),
        "medianUsd": round(float(np.median(s)) * point, 3),
        "meanUsd": round(float(s.mean()) * point, 3),
        "p95Usd": round(float(np.percentile(s, 95)) * point, 3),
        "p99Usd": round(float(np.percentile(s, 99)) * point, 3),
        "maxUsd": round(float(s.max()) * point, 3),
        "medianByServerHourUsd": by_hour,
        "byYear": by_year,
    }


def load_ticks(name: str):
    path = RAW / f"ticks_sample_{name}.csv"
    if not path.exists():
        return None
    with open(path, encoding="utf8") as f:
        r = csv.reader(f)
        next(r)
        rows = [(int(x[0]), float(x[1]), float(x[2]), int(x[3])) for x in r]
    return np.array(rows, dtype=np.float64) if rows else None


def tick_checks(m1: np.ndarray, point: float, fetched_utc: str, manifest: dict) -> dict:
    """Bid/ask evidence from the tick samples: (1) tick clock vs bar clock, (2) are bars built from BID or ASK,
    (3) does the bar 'spread' field agree with the actual bid/ask at the bar, (4) quality of the ticks themselves."""
    res = {}
    fetched = dt.datetime.fromisoformat(fetched_utc)
    # Only files listed in THIS fetch's manifest are read, so a stale file from an earlier fetch can never leak in.
    names = [k[len("ticks_"):] for k in manifest["files"] if k.startswith("ticks_")]
    for name in names:
        tk = load_ticks(name) if manifest["files"][f"ticks_{name}"]["ticks"] else None
        if tk is None:
            res[name] = {"ticks": 0}
            continue
        tms, bid, ask = tk[:, 0].astype(np.int64), tk[:, 1], tk[:, 2]
        e = {"ticks": int(len(tk)), "firstTickClock": stamp(tms[0] // 1000), "lastTickClock": stamp(tms[-1] // 1000)}
        e["tickQuality"] = {
            "askBelowBid": int((ask < bid).sum()),
            "zeroOrNegativeSpread": int((ask <= bid).sum()),
            "zeroBidOrAsk": int(((bid <= 0) | (ask <= 0)).sum()),
            "outOfOrderTimes": int((np.diff(tms) < 0).sum()),
            "spreadUsd": {"min": round(float((ask - bid).min()), 3), "median": round(float(np.median(ask - bid)), 3), "p95": round(float(np.percentile(ask - bid, 95)), 3), "max": round(float((ask - bid).max()), 3)},
        }
        # Per-minute bid/ask OHLC from the ticks (tick clock as given), then match against M1 rows.
        minute = (tms // 1000) // 60 * 60
        order = np.argsort(minute, kind="stable")
        minute, b, k = minute[order], bid[order], ask[order]
        edges = np.flatnonzero(np.diff(minute)) + 1
        starts = np.concatenate([[0], edges])
        ends = np.concatenate([edges, [len(minute)]])
        m1t = {int(x): i for i, x in enumerate(m1[:, 0])}
        best = None
        for off_h in (0, 1, 2, 3, 4):  # trial shift of the TICK clock relative to the bar clock
            hit = 0
            err_bid = 0.0
            err_ask = 0.0
            n = 0
            for s0, e0 in zip(starts, ends):
                mt = int(minute[s0]) + off_h * 3600
                j = m1t.get(mt)
                if j is None:
                    continue
                if e0 - s0 < 3:
                    continue
                n += 1
                err_bid += abs(m1[j, 4] - b[e0 - 1]) + abs(m1[j, 2] - b[s0:e0].max()) + abs(m1[j, 3] - b[s0:e0].min())
                err_ask += abs(m1[j, 4] - k[e0 - 1]) + abs(m1[j, 2] - k[s0:e0].max()) + abs(m1[j, 3] - k[s0:e0].min())
            if n:
                cand = (off_h, n, err_bid / n, err_ask / n)
                if best is None or min(cand[2], cand[3]) < min(best[2], best[3]):
                    best = cand
        if best:
            e["barVsTicks"] = {
                "bestTickClockShiftHours": best[0],
                "minutesCompared": best[1],
                "meanAbsErrorToBidBasedBarUsd": round(best[2], 4),
                "meanAbsErrorToAskBasedBarUsd": round(best[3], 4),
                "conclusion": "bars follow BID" if best[2] < best[3] else "bars follow ASK",
            }
            # bar 'spread' field vs median tick spread within the same minute
            diffs = []
            for s0, e0 in zip(starts, ends):
                j = m1t.get(int(minute[s0]) + best[0] * 3600)
                if j is None or e0 - s0 < 3:
                    continue
                diffs.append((m1[j, 6] * point, float(np.median(k[s0:e0] - b[s0:e0])), float((k[s0] - b[s0]))))
            if diffs:
                d = np.array(diffs)
                e["barSpreadVsTicks"] = {
                    "minutes": len(d),
                    "barSpreadMedianUsd": round(float(np.median(d[:, 0])), 3),
                    "tickMedianSpreadUsd": round(float(np.median(d[:, 1])), 3),
                    "meanAbsDiffToMedianTickSpreadUsd": round(float(np.mean(np.abs(d[:, 0] - d[:, 1]))), 3),
                    "meanAbsDiffToFirstTickSpreadUsd": round(float(np.mean(np.abs(d[:, 0] - d[:, 2]))), 3),
                    "barSpreadEqualsMax?": None,
                }
        res[name] = e
    last_m1 = int(m1[-1, 0])
    res["serverOffsetNowHours"] = round((last_m1 - int(fetched.timestamp())) / 3600.0, 2)
    return res


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((RAW / "fetch-manifest.json").read_text())
    point = manifest["symbolInfo"]["point"]
    report = {"source": {k: manifest["symbolInfo"].get(k) for k in ("symbol", "server", "terminalBuild", "terminalCompany", "point", "digits", "contractSize", "spreadFloat")}, "fetchedAtUtc": manifest["fetchedAtUtc"], "timeframes": {}}
    for tf in PERIOD:
        meta, a = load(tf)
        entry = {"structure": structure(tf, a), "gaps": gaps(tf, a), "spread": spread_report(tf, a, point)}
        if tf in ("H1", "H4"):
            opens = weekly_open(a, tf)
            entry["weeklyOpens"] = timezone_report(opens)
            entry["dstCheck"] = dst_shift_check(opens)
            if tf == "H1":
                entry["timezoneModelCheck"] = timezone_model_check(a)
        report["timeframes"][tf] = entry
        s = entry["structure"]
        print(f"{tf:4} rows={s['rows']:>6} {s['firstServer']}..{s['lastServer']} dup={s['duplicateTimestamps']} ooo={s['outOfOrder']} ohlc={sum(v for k, v in s['ohlcViolations'].items() if k in ('highBelowOpenOrClose','lowAboveOpenOrClose','nonPositive','nanOrInf'))} gaps={entry['gaps']['gapCountsByClass']}")
    _, m1 = load("M1")
    report["ticks"] = tick_checks(m1, point, manifest["fetchedAtUtc"], manifest)
    (OUT / "data-audit.json").write_text(json.dumps(report, indent=2))
    print("written research/reports/data-audit.json")


if __name__ == "__main__":
    main()

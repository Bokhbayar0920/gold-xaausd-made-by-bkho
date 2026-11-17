"""Measure the broker's server-time UTC offset for every trading week of the MT5 history.

    python -I scripts/backtest/measure_mt5_offsets.py

MT5 bars are stamped in the broker's SERVER time, and this broker moves its clock for daylight
saving (not always on the same dates). For each trading week, the MT5 H1 close-to-close returns are
correlated with Yahoo GC=F H1 returns (UTC timestamps) at shifts of 0-5 hours; the best shift is
the offset when it is decisive (correlation >= 0.75, at least 0.4 above the runner-up). Weeks Yahoo
doesn't cover, or that aren't decisive, fall back to the New York daylight-saving rule (UTC+3 while
New York is on summer time, else UTC+2), which matched most measured switches. The current week
uses the live tick's offset when the terminal is reachable.

Writes .backtest-data/mt5/offsets.json: {"weeks": {"<week key>": [offset_hours, "measured"|"rule"|"live"]}}.
Week key = floor((server_time - 2.5 days) / 7 days): a trading week runs Sunday evening to Friday.
"""
import collections
import datetime as dt
import json
import math
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / ".backtest-data"
WEEK = 7 * 86400
SHIFT = int(2.5 * 86400)


def nth_sunday(year: int, month: int, n: int) -> dt.datetime:
    d = dt.datetime(year, month, 1, tzinfo=dt.UTC)
    d += dt.timedelta(days=(6 - d.weekday()) % 7)
    return d + dt.timedelta(weeks=n - 1)


def new_york_summer(utc: dt.datetime) -> bool:
    """US daylight saving: 2:00 local on the second Sunday of March to the first Sunday of November."""
    start = nth_sunday(utc.year, 3, 2) + dt.timedelta(hours=7)
    end = nth_sunday(utc.year, 11, 1) + dt.timedelta(hours=6)
    return start <= utc < end


def week_key(t: int) -> int:
    return (t - SHIFT) // WEEK


def rule_offset(t_server: int) -> int:
    # Approximate UTC from server time with +2, then ask whether New York is on summer time.
    return 3 if new_york_summer(dt.datetime.fromtimestamp(t_server - 2 * 3600, dt.UTC)) else 2


def returns(series: dict[int, float]) -> dict[int, float]:
    return {t: math.log(c / series[t - 3600]) for t, c in series.items() if series.get(t - 3600)}


def corr(pairs: list[tuple[float, float]]) -> float:
    a = [x for x, _ in pairs]
    b = [y for _, y in pairs]
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    va = sum((x - ma) ** 2 for x in a)
    vb = sum((y - mb) ** 2 for y in b)
    return sum((x - ma) * (y - mb) for x, y in pairs) / math.sqrt(va * vb) if va and vb else 0.0


def main() -> None:
    mt = {r[0]: r[4] for r in json.loads((ROOT / "mt5" / "H1.json").read_text())["rows"]}
    yahoo_file = ROOT / "candles.json"
    yahoo = {}
    if yahoo_file.exists():
        yahoo = {c["time"]: c["close"] for c in json.loads(yahoo_file.read_text())["bars"].get("1H", [])}
    mr, yr = returns(mt), returns(yahoo)
    weeks: dict[int, list[int]] = collections.defaultdict(list)
    for t in mt:
        weeks[week_key(t)].append(t)

    live = None
    try:
        import MetaTrader5 as mt5

        if mt5.initialize():
            tick = mt5.symbol_info_tick("XAUUSD")
            if tick is not None:
                live = round((tick.time - time.time()) / 3600)
            mt5.shutdown()
    except Exception:  # noqa: BLE001 - the terminal is optional here
        live = None

    out: dict[str, list] = {}
    counts = collections.Counter()
    current = max(weeks) if weeks else None
    for key, ts in sorted(weeks.items()):
        scores = {}
        for k in range(0, 6):
            pairs = [(mr[t], yr[t - k * 3600]) for t in ts if t in mr and (t - k * 3600) in yr]
            if len(pairs) >= 30:
                scores[k] = corr(pairs)
        ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
        if ranked and ranked[0][1] >= 0.75 and (len(ranked) < 2 or ranked[0][1] - ranked[1][1] >= 0.4):
            out[str(key)] = [ranked[0][0], "measured"]
        elif key == current and live is not None:
            out[str(key)] = [live, "live"]
        else:
            out[str(key)] = [rule_offset(ts[0]), "rule"]
        counts[out[str(key)][1]] += 1
    (ROOT / "mt5" / "offsets.json").write_text(json.dumps({"generatedAt": dt.datetime.now(dt.UTC).isoformat(), "liveOffset": live, "weeks": out}))
    runs = []
    for key in sorted(out, key=int):
        off, src = out[key]
        start = dt.datetime.fromtimestamp(int(key) * WEEK + SHIFT, dt.UTC).date()
        if not runs or runs[-1][1] != off:
            runs.append([start, off, src])
    for start, off, src in runs:
        print(f"from {start}: UTC+{off} ({src})")
    print(dict(counts), "live offset now:", live)


if __name__ == "__main__":
    main()

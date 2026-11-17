"""Download Dukascopy XAUUSD 1-minute bid/ask candles (public, UTC) for the untouched validation period.

    python -I scripts/backtest/fetch_dukascopy.py [START YYYY-MM-DD] [END YYYY-MM-DD]

Default 2019-10-01 .. 2023-07-31 (docs/optimization-protocol.md: 2019 Q4 is indicator warm-up only).
Writes .backtest-data/duka/XAUUSD_M1.csv (gitignored): time (UTC seconds), bid open, high, low,
close, spread (ask close − bid close; on every 10th day only, else nan). Day files are cached in .backtest-data/duka/days/ so a rerun
only fetches what's missing. Read-only public data; a few requests at a time.
"""
import datetime as dt
import lzma
import struct
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / ".backtest-data" / "duka"
DAYS = ROOT / "days"
PAUSE_S = 1.5
URL = "https://datafeed.dukascopy.com/datafeed/XAUUSD/{y}/{m:02d}/{d:02d}/{side}_candles_min_1.bi5"


def fetch(day: dt.date, side: str) -> bytes:
    path = DAYS / f"{day.isoformat()}_{side}.bi5"
    if path.exists():
        return path.read_bytes()
    url = URL.format(y=day.year, m=day.month - 1, d=day.day, side=side)  # Dukascopy months are 0-based
    for attempt in range(12):
        time.sleep(PAUSE_S)  # polite: one request at a time, with a pause
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (GoldDesk backtest)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            path.write_bytes(data)
            return data
        except urllib.error.HTTPError as e:
            if e.code == 404:
                path.write_bytes(b"")
                return b""
            # 429 = rate limited: back off for a full minute (longer each time).
            time.sleep(60 * (1 + attempt) if e.code == 429 else 5 + attempt * 5)
        except Exception:  # noqa: BLE001 - network hiccup: retry
            time.sleep(5 + attempt * 5)
    # Still failing: report it and treat the day as missing (not cached, so a rerun tries again).
    print(f"WARNING: no data after retries: {url}", flush=True)
    return b""


def rows(data: bytes):
    if not data:
        return []
    raw = lzma.decompress(data)
    return [struct.unpack(">5if", raw[i * 24 : (i + 1) * 24]) for i in range(len(raw) // 24)]


def day_bars(day: dt.date):
    # Ask candles only every 10th day: enough to measure the median spread (the server is slow).
    bid = rows(fetch(day, "BID"))
    ask = rows(fetch(day, "ASK")) if day.toordinal() % 10 == 0 else []
    base = int(dt.datetime(day.year, day.month, day.day, tzinfo=dt.UTC).timestamp())
    asks = {r[0]: r for r in ask}
    out = []
    for sec, o, c, lo, hi, vol in bid:
        if vol <= 0:  # no trading in that minute (Dukascopy pads closed markets with flat candles)
            continue
        a = asks.get(sec)
        spread = (a[2] - c) / 1000 if a else float("nan")
        out.append((base + sec, o / 1000, hi / 1000, lo / 1000, c / 1000, spread))
    return out


def main() -> None:
    start = dt.date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else dt.date(2019, 10, 1)
    end = dt.date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else dt.date(2023, 7, 31)
    DAYS.mkdir(parents=True, exist_ok=True)
    days = [start + dt.timedelta(days=k) for k in range((end - start).days + 1)]
    days = [d for d in days if d.weekday() != 5]  # no Saturday sessions
    with ThreadPoolExecutor(max_workers=1) as pool:
        results = list(pool.map(day_bars, days))
    n = 0
    with open(ROOT / "XAUUSD_M1.csv", "w", encoding="utf8") as f:
        f.write("time,open,high,low,close,spread\n")
        for bars in results:
            for t, o, h, lo, c, sp in bars:
                f.write(f"{t},{o:.3f},{h:.3f},{lo:.3f},{c:.3f},{sp:.3f}\n")
                n += 1
    print(f"{n} one-minute bars, {start} → {end} (UTC) → {ROOT / 'XAUUSD_M1.csv'}")


if __name__ == "__main__":
    main()

"""Download HistData.com XAUUSD 1-minute bid bars (free, public) for the untouched validation period.

    python -I scripts/backtest/fetch_histdata.py

Years 2019 (indicator warm-up only) to 2023, one ZIP per year, through the site's own download form.
HistData timestamps are EST without daylight saving (UTC−5 all year); they are converted to UTC here.
Writes .backtest-data/histdata/XAUUSD_M1.csv (gitignored) in the validation loader's format, with the
spread column empty (HistData has no ask quotes), and .backtest-data/histdata/meta.json with the median
spread measured on the Dukascopy bid/ask days downloaded earlier (docs/optimization-protocol.md).
"""
import datetime as dt
import io
import json
import lzma
import re
import statistics
import struct
import time
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / ".backtest-data"
OUT = ROOT / "histdata"
PAGE = "https://www.histdata.com/download-free-forex-historical-data/?/ascii/1-minute-bar-quotes/xauusd/{y}"
UA = {"User-Agent": "Mozilla/5.0 (GoldDesk backtest)"}
EST = dt.timezone(dt.timedelta(hours=-5))


def year_zip(year: int) -> bytes:
    cache = OUT / f"{year}.zip"
    if cache.exists():
        return cache.read_bytes()
    page = urllib.request.urlopen(urllib.request.Request(PAGE.format(y=year), headers=UA), timeout=60).read().decode()
    form = {k: re.search(rf'name="{k}" id="{k}" value="([^"]*)"', page).group(1) for k in ("tk", "date", "datemonth", "platform", "timeframe", "fxpair")}
    req = urllib.request.Request(
        "https://www.histdata.com/get.php",
        data=urllib.parse.urlencode(form).encode(),
        headers={**UA, "Referer": PAGE.format(y=year), "Content-Type": "application/x-www-form-urlencoded"},
    )
    data = urllib.request.urlopen(req, timeout=120).read()
    if not data.startswith(b"PK"):
        raise RuntimeError(f"{year}: not a ZIP ({len(data)} bytes)")
    cache.write_bytes(data)
    time.sleep(3)
    return data


def dukascopy_spread() -> float | None:
    """Median ask−bid close spread over the Dukascopy days that have both files cached."""
    days = ROOT / "duka" / "days"
    spreads: list[float] = []
    for ask in sorted(days.glob("*_ASK.bi5")):
        bid = ask.with_name(ask.name.replace("_ASK", "_BID"))
        if not bid.exists() or not ask.stat().st_size or not bid.stat().st_size:
            continue
        unpack = lambda b: {r[0]: r for r in (struct.unpack(">5if", b[i * 24 : (i + 1) * 24]) for i in range(len(b) // 24))}
        a, bd = unpack(lzma.decompress(ask.read_bytes())), unpack(lzma.decompress(bid.read_bytes()))
        spreads += [(a[t][2] - bd[t][2]) / 1000 for t in bd if t in a and bd[t][5] > 0]
    return round(statistics.median(spreads), 3) if spreads else None


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    rows: list[tuple] = []
    for year in range(2019, 2024):
        z = zipfile.ZipFile(io.BytesIO(year_zip(year)))
        name = next(n for n in z.namelist() if n.endswith(".csv"))
        for line in z.read(name).decode().splitlines():
            stamp, o, h, l, c, _ = line.split(";")
            t = int(dt.datetime.strptime(stamp, "%Y%m%d %H%M%S").replace(tzinfo=EST).timestamp())
            rows.append((t, float(o), float(h), float(l), float(c)))
        print(f"{year}: {name}", flush=True)
    rows.sort()
    end = int(dt.datetime(2023, 8, 1, tzinfo=dt.UTC).timestamp())
    n = 0
    with open(OUT / "XAUUSD_M1.csv", "w", encoding="utf8") as f:
        f.write("time,open,high,low,close,spread\n")
        last = None
        for t, o, h, l, c in rows:
            if t >= end or t == last:
                continue
            f.write(f"{t},{o:.3f},{h:.3f},{l:.3f},{c:.3f},nan\n")
            last = t
            n += 1
    meta = {"source": "HistData.com XAUUSD M1 bid (EST, UTC-5 fixed)", "bars": n, "dukascopyMedianSpread": dukascopy_spread()}
    (OUT / "meta.json").write_text(json.dumps(meta))
    print(f"{n} bars -> {OUT / 'XAUUSD_M1.csv'}; {meta}")


if __name__ == "__main__":
    main()

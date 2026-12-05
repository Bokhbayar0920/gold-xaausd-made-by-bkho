"""Phase 01 research tool: a READ-ONLY copy of the broker's XAUUSD history from the local MT5 terminal.

    python -I research/tools/fetch_mt5_history.py [SYMBOL]

Writes ONLY under research/data/raw/ (gitignored). It calls copy_rates_range, copy_ticks_range and
symbol_info / terminal_info / account_info (server name only) and nothing else: no orders, no account
changes, and it does not touch the production bridge (mt5_bridge/) or the production database.

Times are kept exactly as MT5 returns them: the broker's SERVER time, never silently converted.
The conversion to UTC is a separate, documented step (research/src/load.mts, research/reports).

Output
  raw/<TF>.json   {"meta": {...}, "rows": [[server_time, open, high, low, close, tick_volume, spread_points, real_volume], ...]}
  raw/ticks_sample_<label>.csv   time_msc,bid,ask,flags for a few short windows (bid/ask audit)
  raw/fetch-manifest.json   what was fetched, when, row counts and SHA-256 of every file
"""
import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

import MetaTrader5 as mt5

SYMBOL = sys.argv[1] if len(sys.argv) > 1 else "XAUUSD"
OUT = Path(__file__).resolve().parents[1] / "data" / "raw"
FRAMES = {
    "M1": mt5.TIMEFRAME_M1,
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "M30": mt5.TIMEFRAME_M30,
    "H1": mt5.TIMEFRAME_H1,
    "H4": mt5.TIMEFRAME_H4,
    "D1": mt5.TIMEFRAME_D1,
    "W1": mt5.TIMEFRAME_W1,
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def row(r) -> list:
    return [int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), int(r["tick_volume"]), int(r["spread"]), int(r["real_volume"])]


PAGE = 50_000  # the terminal rejects a single request of ~100k bars ("Invalid params"); 90k works. Page backwards in time.


def fetch_all(tf) -> tuple:
    """Walk backwards from now with copy_rates_from(date_to, count). Pages are keyed by TIME, not position, so a bar
    forming while we fetch cannot shift them. Stops at the first empty page. Returns rows oldest-first. Nothing is
    de-duplicated or repaired here: duplicates/gaps are reported by the audit, not hidden by the fetch."""
    pages = []
    # A naive datetime would be read as LOCAL time by the MetaTrader5 package (a +8h shift on this machine, which
    # opened artificial 8-hour holes at every page boundary in the first attempt). Always pass tz-aware UTC.
    date_to = dt.datetime.now(dt.UTC) + dt.timedelta(days=3)
    while True:
        rates = mt5.copy_rates_from(SYMBOL, tf, date_to, PAGE)
        if rates is None or len(rates) == 0:
            break
        pages.append(rates)
        first = int(rates[0]["time"])
        date_to = dt.datetime.fromtimestamp(first - 1, dt.UTC)
        if len(rates) < PAGE:
            break
    # Assemble newest -> oldest. When the request goes past the first bar the terminal returns the oldest bar AGAIN, so a
    # page may overlap the one after it. Only that page-assembly overlap is trimmed (and counted in the manifest);
    # duplicates that are inside a single page, if there were any, would be kept and reported by the audit.
    rows: list = []
    trimmed = 0
    newest_first = None
    for rates in pages:  # pages[0] is the newest
        page = [row(r) for r in rates]
        if newest_first is not None:
            keep = [r for r in page if r[0] < newest_first]
            trimmed += len(page) - len(keep)
            page = keep
        if page:
            newest_first = page[0][0]
            rows = page + rows
    return rows, trimmed


def main() -> None:
    if not mt5.initialize():
        raise SystemExit(f"MetaTrader 5 terminal not reachable: {mt5.last_error()}")
    manifest: dict = {"fetchedAtUtc": dt.datetime.now(dt.UTC).isoformat(), "symbol": SYMBOL, "files": {}}
    try:
        info = mt5.symbol_info(SYMBOL)
        if info is None:
            raise SystemExit(f"{SYMBOL} not found in the terminal.")
        mt5.symbol_select(SYMBOL, True)
        term = mt5.terminal_info()
        account = mt5.account_info()
        meta_base = {
            "symbol": SYMBOL,
            "server": account.server if account else None,  # the server NAME only; no login, no balance
            "terminalBuild": getattr(term, "build", None),
            "terminalCompany": getattr(term, "company", None),
            "point": info.point,
            "digits": info.digits,
            "contractSize": info.trade_contract_size,
            "tickSize": info.trade_tick_size,
            "spreadFloat": info.spread_float,
            "tradeMode": info.trade_mode,
            "timeBasis": "broker SERVER time (not UTC)",
            "fetchedAtUtc": manifest["fetchedAtUtc"],
        }
        manifest["symbolInfo"] = meta_base
        OUT.mkdir(parents=True, exist_ok=True)
        rows_by_tf = {}
        for name, tf in FRAMES.items():
            rows, trimmed = fetch_all(tf)
            rows_by_tf[name] = rows
            if not rows:
                manifest["files"][name] = {"error": str(mt5.last_error())}
                print(f"{name}: no data ({mt5.last_error()})")
                continue
            path = OUT / f"{name}.json"
            path.write_text(json.dumps({"meta": {**meta_base, "tf": name}, "rows": rows}))
            manifest["files"][name] = {"rows": len(rows), "overlapRowsTrimmed": trimmed, "firstServerTime": rows[0][0], "lastServerTime": rows[-1][0], "sha256": sha256(path)}
            print(f"{name}: {len(rows)} bars")

        # Bid/ask sample: 2-hour tick windows at 15:00-17:00 SERVER time on weekdays at several depths, plus the latest
        # 8 hours. Windows are expressed on the same clock the bars use (server stamps, tz-aware so the package does not
        # shift them). Tick history depth is limited by the broker; an empty window is recorded as empty, never filled.
        last_server = max(r[0] for r in rows_by_tf["M1"])
        base = dt.datetime.fromtimestamp(last_server, dt.UTC)
        windows = {"recent": (base - dt.timedelta(hours=8), base + dt.timedelta(minutes=5))}
        for label, days in (("d7", 7), ("d30", 30), ("d60", 60), ("d90", 90), ("d180", 180), ("d365", 365)):
            day = (base - dt.timedelta(days=days)).replace(hour=15, minute=0, second=0, microsecond=0)
            while day.weekday() >= 5:  # Sat/Sun -> previous Friday
                day -= dt.timedelta(days=1)
            windows[label] = (day, day + dt.timedelta(hours=2))
        for label, (a_, b_) in windows.items():
            ticks = mt5.copy_ticks_range(SYMBOL, a_, b_, mt5.COPY_TICKS_ALL)
            n = 0 if ticks is None else len(ticks)
            entry = {"requestedServerClock": [a_.isoformat(), b_.isoformat()], "ticks": n}
            if n:
                path = OUT / f"ticks_sample_{label}.csv"
                with open(path, "w", encoding="utf8") as f:
                    f.write("time_msc,bid,ask,flags\n")
                    for t in ticks:
                        f.write(f"{int(t['time_msc'])},{float(t['bid'])},{float(t['ask'])},{int(t['flags'])}\n")
                entry["sha256"] = sha256(path)
            manifest["files"][f"ticks_{label}"] = entry
            print(f"ticks {label}: {n}")
    finally:
        mt5.shutdown()
    (OUT / "fetch-manifest.json").write_text(json.dumps(manifest, indent=2))
    print("manifest written")


if __name__ == "__main__":
    main()

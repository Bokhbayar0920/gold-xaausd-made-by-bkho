"""Cross-market check: READ-ONLY copy of closed H1/H4/D1 bars of other symbols from the local MT5 terminal.

    python -I evaluation/cross-market/fetch.py EURUSD GBPUSD USDJPY XAGUSD

Writes only under evaluation/cross-market/data/ (gitignored). Calls symbol_select (adds the symbol to Market Watch so the
terminal serves its history), copy_rates_range and symbol_info; no orders, no account data. Times stay in broker SERVER time
(the runner converts them with research/src/time.mts). Fetched in half-year chunks because a very long request is rejected.
"""
import datetime as dt
import json
import sys
import time
from pathlib import Path

import MetaTrader5 as mt5

OUT = Path(__file__).resolve().parent / "data"
START = dt.datetime(2010, 1, 1, tzinfo=dt.timezone.utc)
FRAMES = {"H1": mt5.TIMEFRAME_H1, "H4": mt5.TIMEFRAME_H4, "D1": mt5.TIMEFRAME_D1}
symbols = sys.argv[1:] or ["EURUSD", "GBPUSD", "USDJPY", "XAGUSD"]

if not mt5.initialize():
    raise SystemExit(f"MT5 initialize failed: {mt5.last_error()}")
try:
    OUT.mkdir(exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc)
    for sym in symbols:
        if not mt5.symbol_select(sym, True) or mt5.symbol_info(sym) is None:
            print(sym, "unavailable"); continue
        info = mt5.symbol_info(sym)
        for name, tf in FRAMES.items():
            rows, seen = [], set()
            a = START
            while a < now:
                b = min(a + dt.timedelta(days=183), now + dt.timedelta(days=2))
                rates = None
                for _ in range(4):
                    rates = mt5.copy_rates_range(sym, tf, a, b)
                    if rates is not None:
                        break
                    time.sleep(2)
                for r in (rates if rates is not None else []):
                    t = int(r["time"])
                    if t not in seen:
                        seen.add(t)
                        rows.append([t, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), int(r["tick_volume"]), int(r["spread"])])
                a = b
            rows.sort()
            (OUT / f"{sym}_{name}.json").write_text(json.dumps({"meta": {"symbol": sym, "point": info.point, "digits": info.digits, "fetchedAtUtc": now.isoformat(), "timesAre": "broker server clock"}, "rows": rows}))
            print(sym, name, len(rows), dt.datetime.fromtimestamp(rows[0][0], dt.timezone.utc).date() if rows else None)
finally:
    mt5.shutdown()

"""Forward test: READ-ONLY copy of closed XAUUSD H1/H4/D1 bars from the local MT5 terminal into evaluation/forward/data/.

    python -I evaluation/forward/fetch.py

Never writes to research/data/raw/ (its SHA-256 hashes are pinned by research/reports/oos-seal.json). Only
copy_rates_range and symbol_info are called: no orders, no account data. Times stay in broker SERVER time; the
runner converts them with research/src/time.mts. The window start is FIXED so indicator warm-up is identical on
every run (a sliding window would shift EMA/ADX values and falsely look like repainting).
"""
import datetime as dt
import json
import time
from pathlib import Path

import MetaTrader5 as mt5

SYMBOL = "XAUUSD"
START = dt.datetime(2023, 1, 1, tzinfo=dt.timezone.utc)
OUT = Path(__file__).resolve().parent / "data"
FRAMES = {"H1": mt5.TIMEFRAME_H1, "H4": mt5.TIMEFRAME_H4, "D1": mt5.TIMEFRAME_D1, "W1": mt5.TIMEFRAME_W1}
# W1 starts earlier: the 1D chart of the product engine takes its bias from the weekly chart and needs warm-up.
STARTS = {"W1": dt.datetime(2015, 1, 1, tzinfo=dt.timezone.utc)}

if not mt5.initialize():
    raise SystemExit(f"MT5 initialize failed: {mt5.last_error()}")
try:
    info = mt5.symbol_info(SYMBOL)
    if info is None:
        raise SystemExit(f"symbol {SYMBOL} unavailable: {mt5.last_error()}")
    now = dt.datetime.now(dt.timezone.utc)
    OUT.mkdir(exist_ok=True)
    for name, tf in FRAMES.items():
        rates = None
        for _ in range(4):  # the terminal sometimes answers 'Call failed' once; retry before giving up
            rates = mt5.copy_rates_range(SYMBOL, tf, STARTS.get(name, START), now + dt.timedelta(days=2))
            if rates is not None and len(rates) > 0:
                break
            time.sleep(2)
        if rates is None or len(rates) == 0:
            raise SystemExit(f"{name}: no rates ({mt5.last_error()})")
        rows = [[int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), int(r["tick_volume"]), int(r["spread"])] for r in rates]
        (OUT / f"{name}.json").write_text(json.dumps({"meta": {"symbol": SYMBOL, "point": info.point, "fetchedAtUtc": now.isoformat(), "startUtc": STARTS.get(name, START).isoformat(), "timesAre": "broker server clock"}, "rows": rows}))
        print(name, len(rows), "last server time", rows[-1][0])
finally:
    mt5.shutdown()

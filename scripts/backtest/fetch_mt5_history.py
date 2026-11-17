"""Download the broker's XAUUSD history from the local MetaTrader 5 terminal, for the backtest.

    python -I scripts/backtest/fetch_mt5_history.py [SYMBOL]

Read-only: it attaches to the running terminal and calls copy_rates_range and nothing else (no
orders, no account changes). Writes .backtest-data/mt5/<TF>.json (gitignored) with each bar as
[server_time, open, high, low, close, tick_volume, spread_points]. Times stay in the broker's
SERVER time here; scripts/backtest/mt5-data.mts converts them to UTC with the measured
daylight-saving offsets (the broker shifts its clock with US daylight saving).
"""
import datetime as dt
import json
import sys
from pathlib import Path

import MetaTrader5 as mt5

SYMBOL = sys.argv[1] if len(sys.argv) > 1 else "XAUUSD"
OUT = Path(__file__).resolve().parents[2] / ".backtest-data" / "mt5"
FRAMES = {
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "M30": mt5.TIMEFRAME_M30,
    "H1": mt5.TIMEFRAME_H1,
    "H4": mt5.TIMEFRAME_H4,
    "D1": mt5.TIMEFRAME_D1,
    "W1": mt5.TIMEFRAME_W1,
}


def main() -> None:
    if not mt5.initialize():
        raise SystemExit(f"MetaTrader 5 terminal not reachable: {mt5.last_error()}")
    try:
        info = mt5.symbol_info(SYMBOL)
        if info is None:
            raise SystemExit(f"{SYMBOL} not found in the terminal.")
        account = mt5.account_info()
        OUT.mkdir(parents=True, exist_ok=True)
        start = dt.datetime(2000, 1, 1)
        end = dt.datetime.now() + dt.timedelta(days=2)
        for name, tf in FRAMES.items():
            rates = mt5.copy_rates_range(SYMBOL, tf, start, end)
            if rates is None or len(rates) == 0:
                print(f"{name}: no data ({mt5.last_error()})")
                continue
            rows = [
                [int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), int(r["tick_volume"]), int(r["spread"])]
                for r in rates
            ]
            meta = {
                "symbol": SYMBOL,
                "server": account.server if account else None,
                "tf": name,
                "point": info.point,
                "digits": info.digits,
                "fetchedAt": dt.datetime.now(dt.UTC).isoformat(),
                "timeBasis": "broker server time",
                "rows": rows,
            }
            (OUT / f"{name}.json").write_text(json.dumps(meta))
            first = dt.datetime.fromtimestamp(rows[0][0], dt.UTC).date()
            last = dt.datetime.fromtimestamp(rows[-1][0], dt.UTC).date()
            print(f"{name}: {len(rows)} bars, {first} -> {last} (server time)")
        # 1-minute bars for intrabar exit simulation, as CSV (server time, like the rest).
        m1 = mt5.copy_rates_range(SYMBOL, mt5.TIMEFRAME_M1, start, end)
        if m1 is not None and len(m1):
            with open(OUT / "M1.csv", "w", encoding="utf8") as f:
                f.write("time,open,high,low,close,spread\n")
                for r in m1:
                    f.write(f"{int(r['time'])},{float(r['open'])},{float(r['high'])},{float(r['low'])},{float(r['close'])},{int(r['spread'])}\n")
            print(f"M1: {len(m1)} bars (CSV)")
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()

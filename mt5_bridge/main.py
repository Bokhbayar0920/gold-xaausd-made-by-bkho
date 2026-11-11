"""
Gold Desk MT5 data bridge: live market data from the MetaTrader 5 terminal on this machine, for
the Gold Desk website (charts, signals, live price). DATA ONLY: it has no way to place, change or
close orders.

    GET /api/health    no token: {"ok": true}, for uptime checks
    GET /api/status    terminal and broker state, the symbol, the learned server-UTC offset
    GET /api/tick      live bid, ask and spread of MT5_SYMBOL
    GET /api/candles   ?tf=M1|M5|M15|M30|H1|H4|D1|W1&count=1..5000: the last bars, oldest first,
                       times in UTC seconds; the last one is still forming

Safety
  - Every request but /api/health needs "Authorization: Bearer <BRIDGE_TOKEN>" (compared in
    constant time). No CORS: web pages can't call it, only the Gold Desk server does.
  - Listens on 127.0.0.1 unless BRIDGE_HOST says otherwise, and then only with TLS
    (BRIDGE_SSL_CERTFILE / BRIDGE_SSL_KEYFILE). Reach it from the internet through a tunnel
    (ngrok, Cloudflare Tunnel): no inbound port has to be opened.
  - No docs or OpenAPI routes. MetaTrader5 calls are serialized (the package isn't thread-safe).

Broker time: MT5 stamps prices in the broker's server time (often UTC+2, UTC+3 in summer). The
offset is learned from live ticks (see server_offset) and saved, or set with
BROKER_UTC_OFFSET_HOURS. Until it's known, /api/candles refuses to answer rather than send bars
at the wrong times.

Run:  python mt5_bridge/main.py     (see mt5_bridge/README.md)
"""

from __future__ import annotations

import hmac
import os
import sys
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import MetaTrader5 as mt5
from fastapi import Depends, FastAPI, Header, HTTPException, Query

# ---------------------------------------------------------------------------
# Configuration: environment variables, or mt5_bridge/.env (KEY=value lines)
# ---------------------------------------------------------------------------


def _load_env_file(path: Path) -> None:
    """Minimal .env reader; real environment variables win."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


_load_env_file(Path(__file__).with_name(".env"))

BRIDGE_TOKEN = os.environ.get("BRIDGE_TOKEN", "")
SYMBOL = os.environ.get("MT5_SYMBOL", "XAUUSD").strip() or "XAUUSD"
HOST = os.environ.get("BRIDGE_HOST", "127.0.0.1").strip() or "127.0.0.1"
PORT = int(os.environ.get("BRIDGE_PORT", "8000"))
SSL_CERTFILE = os.environ.get("BRIDGE_SSL_CERTFILE", "").strip() or None
SSL_KEYFILE = os.environ.get("BRIDGE_SSL_KEYFILE", "").strip() or None
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
MT5_PATH = os.environ.get("MT5_PATH") or None  # optional: path to terminal64.exe
MAX_BARS = 5000

TIMEFRAMES = {
    "M1": mt5.TIMEFRAME_M1,
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "M30": mt5.TIMEFRAME_M30,
    "H1": mt5.TIMEFRAME_H1,
    "H4": mt5.TIMEFRAME_H4,
    "D1": mt5.TIMEFRAME_D1,
    "W1": mt5.TIMEFRAME_W1,
}

_lock = threading.RLock()

# ---------------------------------------------------------------------------
# Broker server time -> UTC
# ---------------------------------------------------------------------------
# A tick's age can't be told from its timestamp alone (a weekend tick is days old), so the offset
# is learned only from ticks that move forward between two reads at most 2 minutes apart, and
# only once two such moves at least 30 s apart agree. A single late tick (e.g. Friday's close
# arriving when the terminal reconnects on Saturday) can't teach it a wrong value. It's saved to
# a file so a weekend restart keeps it. BROKER_UTC_OFFSET_HOURS overrides it.
OFFSET_FILE = Path(__file__).with_name(".server_offset")
_offset_override = os.environ.get("BROKER_UTC_OFFSET_HOURS")
_server_offset: Optional[int] = None
_last_tick: Optional[tuple[float, float]] = None  # (tick time, when we read it)
_candidate: Optional[tuple[int, float]] = None  # (offset seen once, when)
_watch_since = time.time()
_tick_changed_at: Optional[float] = None

if _offset_override not in (None, ""):
    _server_offset = int(round(float(_offset_override) * 3600))
elif OFFSET_FILE.is_file():
    try:
        _server_offset = int(OFFSET_FILE.read_text().strip())
    except ValueError:
        _server_offset = None


def quiet_seconds() -> int:
    """How long the price has been unchanged, as observed by this bridge (a lower bound)."""
    return int(time.time() - (_tick_changed_at or _watch_since))


def server_offset(tick_time_msc: int) -> Optional[int]:
    """Broker server time minus UTC, in seconds, or None until learned."""
    global _server_offset, _last_tick, _candidate, _tick_changed_at
    now = time.time()
    tick_time = tick_time_msc / 1000
    if _last_tick is not None and tick_time > _last_tick[0]:
        _tick_changed_at = now
    if _offset_override in (None, "") and _last_tick is not None:
        prev_time, read_at = _last_tick
        if tick_time > prev_time and now - read_at <= 120:
            seen = int(round((tick_time - now) / 1800) * 1800)
            if -14 * 3600 <= seen <= 14 * 3600:
                if _candidate and _candidate[0] == seen and now - _candidate[1] >= 30:
                    if seen != _server_offset:
                        _server_offset = seen
                        try:
                            OFFSET_FILE.write_text(str(seen))
                        except OSError:
                            pass
                elif not _candidate or _candidate[0] != seen:
                    _candidate = (seen, now)
    _last_tick = (tick_time, now)
    return _server_offset


# ---------------------------------------------------------------------------
# MT5 helpers
# ---------------------------------------------------------------------------


def fail(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def connect() -> None:
    """Attach to the running terminal, re-initializing if the link dropped."""
    if mt5.terminal_info() is not None:
        return
    kwargs = {"path": MT5_PATH} if MT5_PATH else {}
    if not mt5.initialize(**kwargs):
        code, msg = mt5.last_error()
        raise fail(503, "TERMINAL_UNAVAILABLE", f"Can't reach the MT5 terminal ({code}: {msg}). Is it open and logged in?")


def symbol_ready():
    """symbol_info for SYMBOL, made visible in Market Watch so it has ticks and history."""
    info = mt5.symbol_info(SYMBOL)
    if info is None:
        raise fail(404, "SYMBOL_NOT_FOUND", f"Your broker doesn't list {SYMBOL} (set MT5_SYMBOL to its exact name).")
    if not info.visible and not mt5.symbol_select(SYMBOL, True):
        raise fail(503, "SYMBOL_NOT_SELECTED", f"Couldn't add {SYMBOL} to Market Watch.")
    return info


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def _sample_ticks(stop: threading.Event) -> None:
    """Background: read the tick every 15 s so the offset is learned while the market is open."""
    while not stop.wait(15):
        with _lock:
            try:
                connect()
                symbol_ready()
                tick = mt5.symbol_info_tick(SYMBOL)
                if tick is not None:
                    server_offset(tick.time_msc)
            except Exception:  # the next sample retries; never let the sampler die
                pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    stop = threading.Event()
    sampler = threading.Thread(target=_sample_ticks, args=(stop,), daemon=True)
    sampler.start()
    yield
    stop.set()
    with _lock:
        mt5.shutdown()


# No docs/OpenAPI routes: nothing here should be browsable.
app = FastAPI(title="Gold Desk MT5 data bridge", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


def require_token(authorization: str = Header(default="")) -> None:
    """Constant-time check of "Authorization: Bearer <BRIDGE_TOKEN>". An empty token never matches."""
    given = authorization[7:].strip() if authorization[:7].lower() == "bearer " else ""
    if not BRIDGE_TOKEN or not hmac.compare_digest(given.encode(), BRIDGE_TOKEN.encode()):
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Missing or wrong token."})


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/status", dependencies=[Depends(require_token)])
def status():
    with _lock:
        try:
            connect()
            info = symbol_ready()
        except HTTPException as exc:
            return {"connected": False, "message": exc.detail["message"]}
        terminal, account = mt5.terminal_info(), mt5.account_info()
        tick = mt5.symbol_info_tick(SYMBOL)
        offset = server_offset(tick.time_msc) if tick is not None else _server_offset
        return {
            "connected": bool(terminal and terminal.connected),
            "broker": getattr(account, "server", None),
            "symbol": SYMBOL,
            "digits": info.digits,
            "server_utc_offset_hours": None if offset is None else offset / 3600,
            "quiet_seconds": quiet_seconds(),
        }


@app.get("/api/tick", dependencies=[Depends(require_token)])
def tick():
    with _lock:
        connect()
        info = symbol_ready()
        t = mt5.symbol_info_tick(SYMBOL)
        if t is None or t.bid <= 0 or t.ask <= 0 or t.ask < t.bid:
            raise fail(503, "NO_PRICE", f"No live price for {SYMBOL} yet (market closed, or still loading).")
        offset = server_offset(t.time_msc)
        utc = None if offset is None else t.time_msc / 1000 - offset
        return {
            "symbol": SYMBOL,
            "bid": round(float(t.bid), info.digits),
            "ask": round(float(t.ask), info.digits),
            "spread": round(float(t.ask) - float(t.bid), info.digits),
            "digits": info.digits,
            "time": iso(utc) if utc is not None else None,
            # Seconds the price has been unchanged as seen by the bridge; large = market closed.
            "quiet_seconds": quiet_seconds(),
            "server_utc_offset_hours": None if offset is None else offset / 3600,
        }


@app.get("/api/candles", dependencies=[Depends(require_token)])
def candles(
    tf: str = Query(pattern="^(M1|M5|M15|M30|H1|H4|D1|W1)$"),
    count: int = Query(default=500, ge=1, le=MAX_BARS),
):
    with _lock:
        connect()
        info = symbol_ready()
        t = mt5.symbol_info_tick(SYMBOL)
        offset = server_offset(t.time_msc) if t is not None else _server_offset
        if offset is None:
            raise fail(
                503,
                "OFFSET_UNKNOWN",
                "The broker's UTC offset isn't known yet (it's learned from live ticks within a minute of the "
                "market being open). Set BROKER_UTC_OFFSET_HOURS in mt5_bridge/.env to answer before that.",
            )
        rates = mt5.copy_rates_from_pos(SYMBOL, TIMEFRAMES[tf], 0, count)
        if rates is None or len(rates) == 0:
            code, msg = mt5.last_error()
            raise fail(503, "NO_DATA", f"No {tf} history for {SYMBOL} ({code}: {msg}).")
        d = info.digits
        bars = [
            {
                # Bars are stamped at their open in server time; the current offset is applied to all
                # (bars from before the last daylight-saving switch are an hour off, weeks back).
                "time": int(r["time"]) - offset,
                "open": round(float(r["open"]), d),
                "high": round(float(r["high"]), d),
                "low": round(float(r["low"]), d),
                "close": round(float(r["close"]), d),
            }
            for r in rates
        ]
        return {"symbol": SYMBOL, "tf": tf, "server_utc_offset_hours": offset / 3600, "candles": bars}


if __name__ == "__main__":
    import uvicorn

    if len(BRIDGE_TOKEN) < 16:
        sys.exit("BRIDGE_TOKEN is missing or shorter than 16 characters. Set it in mt5_bridge/.env (see .env.example).")
    if HOST not in LOOPBACK and not (SSL_CERTFILE and SSL_KEYFILE):
        sys.exit(
            f"BRIDGE_HOST={HOST} would expose the bridge without TLS. Keep 127.0.0.1 and use a tunnel, "
            "or set BRIDGE_SSL_CERTFILE and BRIDGE_SSL_KEYFILE."
        )
    uvicorn.run(app, host=HOST, port=PORT, ssl_certfile=SSL_CERTFILE, ssl_keyfile=SSL_KEYFILE, log_level="info")

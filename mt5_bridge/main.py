"""
Gold Desk MT5 data bridge: live market data from the MetaTrader 5 terminal on this machine, for
the Gold Desk website (charts, signals, live price). DATA ONLY: it has no way to place, change or
close orders.

    GET /health       no token: terminal, detected symbol, quote freshness, server timestamp
    GET /api/health    alias for /health, including legacy {"ok": true}
    GET /api/status    terminal and broker state, the symbol, the learned server-UTC offset
    GET /api/tick      live bid, ask and spread of MT5_SYMBOL
    GET /api/candles   ?tf=M1|M5|M15|M30|H1|H4|D1|W1&count=1..5000: the last bars, oldest first,
                       times in UTC seconds; the last one is still forming

Safety
  - Every request but /health and /api/health needs "Authorization: Bearer <BRIDGE_TOKEN>" (compared in
    constant time). No CORS: web pages can't call it, only the Gold Desk server does.
  - Listens on 127.0.0.1 unless BRIDGE_HOST says otherwise, and then only with TLS
    (BRIDGE_SSL_CERTFILE / BRIDGE_SSL_KEYFILE). Reach it from the internet through a tunnel
    (Cloudflare Tunnel): no inbound port has to be opened.
  - No docs or OpenAPI routes. MetaTrader5 calls are serialized (the package isn't thread-safe).

Broker time: MT5 stamps prices in the broker's server time (often UTC+2, UTC+3 in summer). The
offset is learned from live ticks (see server_offset) and saved, or set with
BROKER_UTC_OFFSET_HOURS. Until it's known, /api/candles refuses to answer rather than send bars
at the wrong times.

Run:  python mt5_bridge/main.py     (see mt5_bridge/README.md)
"""

from __future__ import annotations

import hmac
import json
import math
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
from fastapi.responses import StreamingResponse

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
TICK_CACHE_SECONDS = 0.1
CANDLE_CACHE_SECONDS = 1.0
ERROR_CACHE_SECONDS = 1.0
MT5_CONNECT_TIMEOUT_MS = 2000
_detected_symbol: Optional[str] = None
_quote_cache: Optional[tuple[float, dict]] = None
# One bounded entry per MT5 timeframe; count variations share the largest fetched window.
_candle_cache: dict[str, dict] = {}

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
TIMEFRAME_ALIASES = dict(zip(
    ("1M", "5M", "15M", "30M", "1H", "4H", "1D", "1W"), TIMEFRAMES
))
TF_PATTERN = "^(M1|M5|M15|M30|H1|H4|D1|W1|1m|5m|15m|30m|1h|4h|1D|1W)$"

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
    """Attach to the terminal (the startup script first checks that MT5 is running)."""
    if mt5.terminal_info() is not None:
        return
    # Bound cold/disconnected probes instead of the SDK's default 60-second wait.
    args = (MT5_PATH,) if MT5_PATH else ()
    if not mt5.initialize(*args, timeout=MT5_CONNECT_TIMEOUT_MS):
        code, msg = mt5.last_error()
        raise fail(503, "TERMINAL_UNAVAILABLE", f"MetaTrader 5 is not open or not logged in ({code}: {msg}). Open terminal64.exe manually.")


def symbol_ready():
    """Prefer the configured symbol, then exact XAUUSD, then a deterministic suffix match."""
    global _detected_symbol
    info = mt5.symbol_info(_detected_symbol or SYMBOL)
    if info is None:
        info = mt5.symbol_info(SYMBOL) if _detected_symbol else None
    if info is None:
        candidates = mt5.symbols_get(group="*XAUUSD*") or ()
        candidates = sorted(
            (item for item in candidates if item.name.upper().startswith("XAUUSD")),
            key=lambda item: (item.name.upper() != "XAUUSD", len(item.name), item.name),
        )
        info = candidates[0] if candidates else None
    if info is None:
        _detected_symbol = None
        raise fail(404, "SYMBOL_NOT_FOUND", "No XAUUSD symbol found. Set MT5_SYMBOL to your broker's exact gold symbol.")
    if not info.visible and not mt5.symbol_select(info.name, True):
        raise fail(503, "SYMBOL_NOT_SELECTED", f"Couldn't add {info.name} to Market Watch.")
    if _detected_symbol != info.name:
        _candle_cache.clear()
    _detected_symbol = info.name
    return info


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def quote_snapshot() -> dict:
    """Shared single-flight snapshot for health, tick and candles. Caller holds _lock."""
    global _quote_cache
    now = time.monotonic()
    if _quote_cache is not None and now < _quote_cache[0]:
        return _quote_cache[1]
    snapshot = {"connected": False, "symbol": None, "info": None, "tick": None,
                "offset": _server_offset, "error": None}
    try:
        connect()
        terminal = mt5.terminal_info()
        snapshot["connected"] = bool(terminal and terminal.connected)
        if not snapshot["connected"]:
            raise fail(503, "TERMINAL_DISCONNECTED", "MetaTrader 5 is not connected to its broker.")
        info = symbol_ready()
        snapshot.update(symbol=info.name, info=info)
        t = mt5.symbol_info_tick(info.name)
        if t is None or not all(math.isfinite(value) for value in (t.bid, t.ask, t.time_msc)) or t.bid <= 0 or t.ask <= 0 or t.ask < t.bid:
            raise fail(503, "NO_PRICE", f"No live price for {info.name} yet (market closed, or still loading).")
        snapshot.update(tick=t, offset=server_offset(t.time_msc))
    except HTTPException as exc:
        snapshot["error"] = exc
    except Exception:
        snapshot["error"] = fail(503, "TERMINAL_UNAVAILABLE", "MetaTrader 5 is unavailable; open the terminal and log in.")
    if snapshot["error"] is not None:
        _candle_cache.clear()
    ttl = ERROR_CACHE_SECONDS if snapshot["error"] is not None else TICK_CACHE_SECONDS
    _quote_cache = (time.monotonic() + ttl, snapshot)
    return snapshot


def checked_quote(require_price: bool = True) -> dict:
    snapshot = quote_snapshot()
    error = snapshot["error"]
    if error is not None and (require_price or error.detail["code"] != "NO_PRICE"):
        raise error
    return snapshot


def _sample_ticks(stop: threading.Event) -> None:
    """Background: read the tick every 15 s so the offset is learned while the market is open."""
    while not stop.wait(15):
        with _lock:
            try:
                quote_snapshot()
            except Exception:  # the next sample retries; never let the sampler die
                pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    stop = threading.Event()
    sampler = threading.Thread(target=_sample_ticks, args=(stop,), daemon=True)
    sampler.start()
    yield
    stop.set()
    sampler.join(timeout=2)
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


@app.get("/health")
@app.get("/api/health")
def health():
    with _lock:
        snapshot = quote_snapshot()
        t, info, offset = snapshot["tick"], snapshot["info"], snapshot["offset"]
        now = time.time()
        return {
            "ok": True,  # Process liveness, retained for existing uptime probes.
            "mt5Connected": snapshot["connected"],
            "symbol": snapshot["symbol"],
            "bid": None if t is None else round(float(t.bid), info.digits),
            "ask": None if t is None else round(float(t.ask), info.digits),
            "spread": None if t is None else round(float(t.ask) - float(t.bid), info.digits),
            "lastTickAgeMs": None if t is None or offset is None else max(0, int(now * 1000 - (t.time_msc - offset * 1000))),
            "serverTimestamp": iso(now),
        }


@app.get("/api/status", dependencies=[Depends(require_token)])
def status():
    with _lock:
        try:
            snapshot = checked_quote(require_price=False)
            info = snapshot["info"]
        except HTTPException as exc:
            return {"connected": False, "message": exc.detail["message"]}
        terminal, account = mt5.terminal_info(), mt5.account_info()
        offset = snapshot["offset"]
        return {
            "connected": bool(terminal and terminal.connected),
            "broker": getattr(account, "server", None),
            "symbol": snapshot["symbol"],
            "digits": info.digits,
            "server_utc_offset_hours": None if offset is None else offset / 3600,
            "quiet_seconds": quiet_seconds(),
        }


def tick_payload(snapshot: dict) -> dict:
    """The /tick answer for a good quote snapshot (shared with the /api/stream feed). Caller holds _lock."""
    info, t, offset = snapshot["info"], snapshot["tick"], snapshot["offset"]
    utc = None if offset is None else t.time_msc / 1000 - offset
    return {
        "symbol": snapshot["symbol"],
        "bid": round(float(t.bid), info.digits),
        "ask": round(float(t.ask), info.digits),
        "spread": round(float(t.ask) - float(t.bid), info.digits),
        "digits": info.digits,
        "time": iso(utc) if utc is not None else None,
        # Seconds the price has been unchanged as seen by the bridge; large = market closed.
        "quiet_seconds": quiet_seconds(),
        "server_utc_offset_hours": None if offset is None else offset / 3600,
    }


@app.get("/tick", dependencies=[Depends(require_token)])
@app.get("/api/tick", dependencies=[Depends(require_token)])
def tick(tf: str = Query(default="M1", pattern=TF_PATTERN)):
    # A quote is independent of timeframe; accept all eight names without duplicating the cache.
    with _lock:
        return tick_payload(checked_quote())


def rates_to_bars(rates, offset: int, digits: int) -> list:
    """MT5 rates -> oldest-first bars stamped at their UTC open. The current offset is applied to all
    (bars from before the last daylight-saving switch are an hour off, weeks back)."""
    return [
        {
            "time": int(r["time"]) - offset,
            "open": round(float(r["open"]), digits),
            "high": round(float(r["high"]), digits),
            "low": round(float(r["low"]), digits),
            "close": round(float(r["close"]), digits),
        }
        for r in rates
    ]


@app.get("/candles", dependencies=[Depends(require_token)])
@app.get("/api/candles", dependencies=[Depends(require_token)])
def candles(
    tf: str = Query(pattern=TF_PATTERN),
    count: int = Query(default=500, ge=1, le=MAX_BARS),
):
    with _lock:
        snapshot = checked_quote(require_price=False)
        info, offset = snapshot["info"], snapshot["offset"]
        if offset is None:
            raise fail(
                503,
                "OFFSET_UNKNOWN",
                "The broker's UTC offset isn't known yet (it's learned from live ticks within a minute of the "
                "market being open). Set BROKER_UTC_OFFSET_HOURS in mt5_bridge/.env to answer before that.",
            )
        canonical = TIMEFRAME_ALIASES.get(tf.upper(), tf)
        cached = _candle_cache.get(canonical)
        if cached and cached["symbol"] == info.name and cached["offset"] == offset and time.monotonic() < cached["expires"]:
            if cached.get("error") is not None:
                raise cached["error"]
            if count <= cached["count"]:
                return {"symbol": info.name, "tf": tf, "server_utc_offset_hours": offset / 3600,
                        "candles": cached["bars"][-count:]}
        fetch_count = max(count, cached["count"] if cached else 0)
        try:
            rates = mt5.copy_rates_from_pos(info.name, TIMEFRAMES[canonical], 0, fetch_count)
            if rates is None or len(rates) == 0:
                code, msg = mt5.last_error()
                raise fail(503, "NO_DATA", f"No {tf} history for {info.name} ({code}: {msg}).")
        except Exception as exc:
            error = exc if isinstance(exc, HTTPException) else fail(503, "NO_DATA", f"MT5 history is unavailable for {info.name}.")
            _candle_cache[canonical] = {"symbol": info.name, "offset": offset, "count": fetch_count,
                                       "expires": time.monotonic() + ERROR_CACHE_SECONDS, "error": error}
            raise error
        bars = rates_to_bars(rates, offset, info.digits)
        _candle_cache[canonical] = {"symbol": info.name, "offset": offset, "count": fetch_count,
                                   "expires": time.monotonic() + CANDLE_CACHE_SECONDS, "bars": bars}
        return {"symbol": info.name, "tf": tf, "server_utc_offset_hours": offset / 3600, "candles": bars[-count:]}


# ---------------------------------------------------------------------------
# Live stream (Server-Sent Events): the price-action monitor's feed. Data only, like every route here.
# ---------------------------------------------------------------------------
STREAM_INTERVAL = 0.1  # seconds between cycles: one tick read and the last two bars of each timeframe
STREAM_HEARTBEAT = 1.0  # an unchanged tick is repeated at least this often, so silence means a dead link


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


def stream_cycle(state: dict) -> list:
    """One poll: returns the SSE messages to send. `state` carries what was last sent (starts as {})."""
    out: list = []
    now = time.monotonic()
    with _lock:
        snapshot = quote_snapshot()
        error = snapshot["error"]
        if error is not None and error.detail.get("code") != "NO_PRICE":
            detail = error.detail
            key = ("down", detail["code"])
            if state.get("down") != key or now - state.get("down_at", 0.0) >= 5.0:
                out.append(sse("down", {"code": detail["code"], "message": detail["message"], "serverTimestamp": iso(time.time())}))
                state["down"], state["down_at"] = key, now
            state["bars"] = {}  # after an outage every timeframe is sent again
            return out
        state["down"] = None
        t = snapshot["tick"]
        if t is not None:
            sig = (t.bid, t.ask, t.time_msc)
            if sig != state.get("tick") or now - state.get("tick_at", 0.0) >= STREAM_HEARTBEAT:
                out.append(sse("tick", tick_payload(snapshot)))
                state["tick"], state["tick_at"] = sig, now
        offset, info = snapshot["offset"], snapshot["info"]
        if offset is None or info is None:
            return out  # bar times are unknown until the broker's UTC offset is learned (like /candles)
        sent = state.setdefault("bars", {})
        for tf, code in TIMEFRAMES.items():
            try:
                rates = mt5.copy_rates_from_pos(info.name, code, 0, 2)
            except Exception:
                rates = None
            if rates is None or len(rates) == 0:
                continue
            bars = rates_to_bars(rates, offset, info.digits)
            sig = (offset, tuple((b["time"], b["open"], b["high"], b["low"], b["close"]) for b in bars))
            if sent.get(tf) != sig:
                sent[tf] = sig
                out.append(sse("bars", {"tf": tf, "candles": bars, "serverTimestamp": iso(time.time())}))
    return out


def stream_events(max_cycles: Optional[int] = None, sleep=time.sleep):
    """The endless event generator (max_cycles only for tests): ~100 ms per cycle, never faster."""
    state: dict = {}
    cycles = 0
    while max_cycles is None or cycles < max_cycles:
        started = time.monotonic()
        try:
            for message in stream_cycle(state):
                yield message
        except Exception:  # never let one bad poll end the stream; the client's watchdog covers silence
            yield sse("down", {"code": "STREAM_ERROR", "message": "The stream hit an error and is retrying."})
        cycles += 1
        sleep(max(0.0, STREAM_INTERVAL - (time.monotonic() - started)))


@app.get("/stream", dependencies=[Depends(require_token)])
@app.get("/api/stream", dependencies=[Depends(require_token)])
def stream():
    return StreamingResponse(
        stream_events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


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

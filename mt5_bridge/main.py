"""
Gold Desk MT5 bridge: live market data from the MetaTrader 5 terminal on this machine, for the Gold
Desk website (charts, signals, live price), and, ONLY when TRADING_ENABLED=1, three order routes for
the owner's Telegram buttons (POST /api/order, /api/breakeven, /api/close). With trading off (the
default) those routes refuse every request and the bridge can't place, change or close orders.

    GET /api/health    no token: {"ok": true}, for uptime checks
    GET /api/status    terminal and broker state, the symbol, the learned server-UTC offset
    GET /api/tick      live bid, ask and spread of MT5_SYMBOL
    GET /api/candles   ?tf=M1|M5|M15|M30|H1|H4|D1|W1&count=1..5000: the last bars, oldest first,
                       times in UTC seconds; the last one is still forming
    POST /api/order      {side: BUY|SELL, sl, tp, volume?, setupId}: market order on MT5_SYMBOL
    POST /api/breakeven  {ticket | setupId}: the position's stop loss to its entry price
    POST /api/close      {ticket | setupId | closeAll: true}: close at market

Trading safety (order routes)
  - Off unless TRADING_ENABLED=1. Real-money accounts are refused unless ALLOW_REAL_ACCOUNT=1
    (demo and contest accounts are allowed once trading is on).
  - Volume defaults to 0.01 lots and is capped at MAX_ORDER_LOTS (default 0.05); stops are required
    and must be on the right side of the current price.
  - One position per setup: the order comment carries a short tag of the setupId, and a second order
    for the same setup is refused while that position is open (checked under the MT5 lock, so two
    clicks can't race). Orders are never retried by the bridge.

Safety
  - Every request but /api/health needs "Authorization: Bearer <BRIDGE_TOKEN>" or
    "X-Bridge-Token: <BRIDGE_TOKEN>" (compared in constant time). No CORS: web pages can't call it,
    only the Gold Desk server does.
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

import hashlib
import hmac
import os
import re
import sys
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import MetaTrader5 as mt5
from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query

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


def _flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in ("1", "true", "yes", "on")


def _float_env(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, "") or default)
    except ValueError:
        return default


TRADING_ENABLED = _flag("TRADING_ENABLED")
ALLOW_REAL_ACCOUNT = _flag("ALLOW_REAL_ACCOUNT")
MAX_ORDER_LOTS = _float_env("MAX_ORDER_LOTS", 0.05)
DEFAULT_ORDER_LOTS = 0.01
MAX_SLIPPAGE_POINTS = int(_float_env("MAX_SLIPPAGE_POINTS", 30))
# Identifies Gold Desk's own orders and positions in the terminal.
MAGIC = 20261113
SETUP_ID_RE = re.compile(r"^[0-9A-Za-z]{2,3}:[a-z0-9-]{3,20}:(long|short):\d{6,12}$")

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


def require_token(authorization: str = Header(default=""), x_bridge_token: str = Header(default="")) -> None:
    """Constant-time check of "Authorization: Bearer <BRIDGE_TOKEN>" or "X-Bridge-Token: <BRIDGE_TOKEN>".
    An empty token never matches."""
    given = authorization[7:].strip() if authorization[:7].lower() == "bearer " else x_bridge_token.strip()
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


# ---------------------------------------------------------------------------
# Order routes (owner's Telegram buttons). Off unless TRADING_ENABLED=1.
# ---------------------------------------------------------------------------


def setup_tag(setup_id: str) -> str:
    """A short, stable tag of a setup id for the order comment (MT5 comments hold at most 31 characters)."""
    return "GD " + hashlib.sha1(setup_id.encode()).hexdigest()[:12]


def trading_guard() -> None:
    """Refuses unless trading is switched on and the account is allowed. Call under _lock, after connect()."""
    if not TRADING_ENABLED:
        raise fail(403, "TRADING_DISABLED", "Trading is off on this bridge (set TRADING_ENABLED=1 in mt5_bridge/.env and restart).")
    account = mt5.account_info()
    if account is None:
        raise fail(503, "NO_ACCOUNT", "MetaTrader 5 isn't logged in to a trading account.")
    if getattr(account, "trade_mode", None) == getattr(mt5, "ACCOUNT_TRADE_MODE_REAL", 2) and not ALLOW_REAL_ACCOUNT:
        raise fail(403, "REAL_ACCOUNT_BLOCKED", "This is a real-money account; set ALLOW_REAL_ACCOUNT=1 in mt5_bridge/.env to allow orders on it.")
    terminal = mt5.terminal_info()
    if terminal is not None and not getattr(terminal, "trade_allowed", True):
        raise fail(403, "ALGO_TRADING_OFF", "Algo trading is disabled in the MT5 terminal (enable the 'Algo Trading' button).")


def filling_mode(info) -> int:
    flags = int(getattr(info, "filling_mode", 0) or 0)
    if flags & 1:
        return mt5.ORDER_FILLING_FOK
    if flags & 2:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def our_positions():
    return [p for p in (mt5.positions_get(symbol=SYMBOL) or []) if p.symbol == SYMBOL]


def find_position(ticket: Optional[int], setup_id: Optional[str]):
    """The open position by ticket, or by the setup's tag. 404 when there is none."""
    if ticket is not None:
        found = [p for p in (mt5.positions_get(ticket=int(ticket)) or []) if p.symbol == SYMBOL]
    elif setup_id:
        tag = setup_tag(setup_id)
        found = [p for p in our_positions() if (p.comment or "") == tag]
    else:
        raise fail(400, "BAD_REQUEST", "Give a ticket or a setupId.")
    if not found:
        raise fail(404, "NO_POSITION", "No open position with that ticket / setup.")
    return found[0]


def send_checked(request: dict, what: str):
    result = mt5.order_send(request)
    if result is None:
        code, msg = mt5.last_error()
        raise fail(502, "ORDER_SEND_FAILED", f"{what}: the terminal refused the request ({code}: {msg}).")
    if result.retcode not in (mt5.TRADE_RETCODE_DONE, getattr(mt5, "TRADE_RETCODE_PLACED", 10008)):
        raise fail(409, "ORDER_REJECTED", f"{what}: rejected by the broker (retcode {result.retcode}: {getattr(result, 'comment', '')}).")
    return result


def side_of(position) -> str:
    return "BUY" if position.type == mt5.POSITION_TYPE_BUY else "SELL"


@app.post("/api/order", dependencies=[Depends(require_token)])
def order(body: dict = Body(...)):
    side = str(body.get("side", "")).upper()
    setup_id = str(body.get("setupId", ""))
    try:
        sl, tp = float(body.get("sl")), float(body.get("tp"))
        volume = float(body.get("volume", DEFAULT_ORDER_LOTS) or DEFAULT_ORDER_LOTS)
    except (TypeError, ValueError):
        raise fail(400, "BAD_REQUEST", "sl, tp and volume must be numbers.")
    if side not in ("BUY", "SELL"):
        raise fail(400, "BAD_REQUEST", "side must be BUY or SELL.")
    if not SETUP_ID_RE.match(setup_id) or setup_id.split(":")[2] != ("long" if side == "BUY" else "short"):
        raise fail(400, "BAD_REQUEST", "setupId is missing, malformed, or for the other side.")
    if not (sl > 0 and tp > 0 and volume > 0):
        raise fail(400, "BAD_REQUEST", "sl, tp and volume must be positive.")
    if volume > MAX_ORDER_LOTS + 1e-9:
        raise fail(400, "VOLUME_TOO_LARGE", f"volume {volume} is above MAX_ORDER_LOTS {MAX_ORDER_LOTS}.")
    with _lock:
        connect()
        info = symbol_ready()
        trading_guard()
        tag = setup_tag(setup_id)
        existing = [p for p in our_positions() if (p.comment or "") == tag]
        if existing:
            raise fail(409, "DUPLICATE_SETUP", f"A position for this setup is already open (ticket {existing[0].ticket}).")
        step = float(getattr(info, "volume_step", 0.01) or 0.01)
        volume = max(float(getattr(info, "volume_min", 0.01) or 0.01), round(int(volume / step + 1e-9) * step, 8))
        if volume > MAX_ORDER_LOTS + 1e-9:
            raise fail(400, "VOLUME_TOO_LARGE", f"the broker's minimum volume is above MAX_ORDER_LOTS {MAX_ORDER_LOTS}.")
        t = mt5.symbol_info_tick(SYMBOL)
        if t is None or t.bid <= 0 or t.ask < t.bid:
            raise fail(503, "NO_PRICE", f"No live price for {SYMBOL} (market closed?).")
        price = float(t.ask if side == "BUY" else t.bid)
        exit_price = float(t.bid if side == "BUY" else t.ask)
        # The stop and target must still be on the right side of the market (price may have moved since the alert).
        if side == "BUY" and not (sl < exit_price and tp > price):
            raise fail(409, "STOPS_INVALID", f"For a BUY at {price} the stop must be below {exit_price} and the target above {price} (stop {sl}, target {tp}).")
        if side == "SELL" and not (sl > exit_price and tp < price):
            raise fail(409, "STOPS_INVALID", f"For a SELL at {price} the stop must be above {exit_price} and the target below {price} (stop {sl}, target {tp}).")
        d = info.digits
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": SYMBOL,
            "volume": volume,
            "type": mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL,
            "price": price,
            "sl": round(sl, d),
            "tp": round(tp, d),
            "deviation": MAX_SLIPPAGE_POINTS,
            "magic": MAGIC,
            "comment": tag,
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": filling_mode(info),
        }
        result = send_checked(request, "Order")
        return {
            "ok": True,
            "ticket": int(result.order),
            "deal": int(getattr(result, "deal", 0) or 0),
            "side": side,
            "price": round(float(result.price or price), d),
            "volume": float(result.volume or volume),
            "sl": round(sl, d),
            "tp": round(tp, d),
            "setupId": setup_id,
        }


@app.post("/api/breakeven", dependencies=[Depends(require_token)])
def breakeven(body: dict = Body(...)):
    ticket = body.get("ticket")
    setup_id = body.get("setupId")
    if ticket is not None and not str(ticket).isdigit():
        raise fail(400, "BAD_REQUEST", "ticket must be a number.")
    with _lock:
        connect()
        info = symbol_ready()
        trading_guard()
        pos = find_position(int(ticket) if ticket is not None else None, str(setup_id) if setup_id else None)
        t = mt5.symbol_info_tick(SYMBOL)
        entry = round(float(pos.price_open), info.digits)
        # A stop at the entry must be on the losing side of the current exit price.
        if t is not None:
            if side_of(pos) == "BUY" and not (entry < float(t.bid)):
                raise fail(409, "NOT_IN_PROFIT", f"The BUY isn't above its entry {entry} (bid {t.bid}): a stop there would close it at once.")
            if side_of(pos) == "SELL" and not (entry > float(t.ask)):
                raise fail(409, "NOT_IN_PROFIT", f"The SELL isn't below its entry {entry} (ask {t.ask}): a stop there would close it at once.")
        send_checked({"action": mt5.TRADE_ACTION_SLTP, "symbol": SYMBOL, "position": int(pos.ticket), "sl": entry, "tp": float(pos.tp)}, "Breakeven")
        return {"ok": True, "ticket": int(pos.ticket), "side": side_of(pos), "sl": entry, "tp": float(pos.tp)}


@app.post("/api/close", dependencies=[Depends(require_token)])
def close(body: dict = Body(...)):
    ticket = body.get("ticket")
    setup_id = body.get("setupId")
    close_all = body.get("closeAll") is True
    if ticket is not None and not str(ticket).isdigit():
        raise fail(400, "BAD_REQUEST", "ticket must be a number.")
    with _lock:
        connect()
        info = symbol_ready()
        trading_guard()
        positions = our_positions() if close_all else [find_position(int(ticket) if ticket is not None else None, str(setup_id) if setup_id else None)]
        closed = []
        for pos in positions:
            t = mt5.symbol_info_tick(SYMBOL)
            if t is None:
                raise fail(503, "NO_PRICE", f"No live price for {SYMBOL} (market closed?).")
            buy = side_of(pos) == "BUY"
            profit_before = float(pos.profit)
            result = send_checked(
                {
                    "action": mt5.TRADE_ACTION_DEAL,
                    "symbol": SYMBOL,
                    "position": int(pos.ticket),
                    "volume": float(pos.volume),
                    "type": mt5.ORDER_TYPE_SELL if buy else mt5.ORDER_TYPE_BUY,
                    "price": float(t.bid if buy else t.ask),
                    "deviation": MAX_SLIPPAGE_POINTS,
                    "magic": MAGIC,
                    "comment": "GD close",
                    "type_time": mt5.ORDER_TIME_GTC,
                    "type_filling": filling_mode(info),
                },
                "Close",
            )
            # Realized result from the closing deal when the terminal has it, else the floating P/L just before.
            profit = profit_before
            deals = mt5.history_deals_get(position=int(pos.ticket)) if hasattr(mt5, "history_deals_get") else None
            if deals:
                exits = [dl for dl in deals if getattr(dl, "entry", None) == getattr(mt5, "DEAL_ENTRY_OUT", 1)]
                if exits:
                    profit = sum(float(dl.profit) + float(getattr(dl, "swap", 0)) + float(getattr(dl, "commission", 0)) for dl in exits)
            closed.append({"ticket": int(pos.ticket), "side": side_of(pos), "volume": float(pos.volume), "price": round(float(result.price or 0), info.digits), "profit": round(profit, 2)})
        return {"ok": True, "closed": closed, "profit": round(sum(c["profit"] for c in closed), 2)}


if __name__ == "__main__":
    import uvicorn

    if len(BRIDGE_TOKEN) < 16:
        sys.exit("BRIDGE_TOKEN is missing or shorter than 16 characters. Set it in mt5_bridge/.env (see .env.example).")
    if HOST not in LOOPBACK and not (SSL_CERTFILE and SSL_KEYFILE):
        sys.exit(
            f"BRIDGE_HOST={HOST} would expose the bridge without TLS. Keep 127.0.0.1 and use a tunnel, "
            "or set BRIDGE_SSL_CERTFILE and BRIDGE_SSL_KEYFILE."
        )
    print(f"Trading routes: {'ON' if TRADING_ENABLED else 'off'} (real-money accounts {'allowed' if ALLOW_REAL_ACCOUNT else 'refused'}, max {MAX_ORDER_LOTS} lots)")
    uvicorn.run(app, host=HOST, port=PORT, ssl_certfile=SSL_CERTFILE, ssl_keyfile=SSL_KEYFILE, log_level="info")

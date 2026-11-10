"""
Gold Desk MT5 bridge: a small local HTTP service between the Next.js app and
the MetaTrader 5 terminal running on this machine.

    GET  /api/status     terminal + account state, and whether trading is allowed
    GET  /api/price      live bid/ask and contract rules for a symbol (default XAUUSD)
    POST /api/trade      validate and send one order (or only check it, dry_run=true)
    GET  /api/positions  open positions and pending orders, today's P&L, pause state
    GET  /api/deals      closed deals and balance operations for the last N days
    POST /api/close      close one position by ticket (allowed while paused: getting out is fine)
    POST /api/close-all  emergency stop: pause, cancel pending orders, close positions
    POST /api/resume     allow new orders again after an emergency stop

Safety
  - Every request needs the token: "Authorization: Bearer <BRIDGE_TOKEN>" (or the older
    X-Bridge-Token header). No CORS, so web pages can't call it; only the Next.js server does.
  - Listens on 127.0.0.1 unless BRIDGE_HOST says otherwise, and then only with TLS
    (BRIDGE_SSL_CERTFILE / BRIDGE_SSL_KEYFILE): the token must never cross the internet in
    plain HTTP. On a VPS, prefer a tunnel (ngrok, Cloudflare Tunnel) and keep 127.0.0.1:
    no inbound port has to be opened at all.
  - Refuses to trade a REAL account unless ALLOW_REAL_ACCOUNT=true.
  - Only symbols in ALLOWED_SYMBOLS, at most MAX_ORDER_LOTS per order, and
    every order must carry a stop loss and a take profit.
  - Every order is checked with mt5.order_check() before mt5.order_send().
  - A client_id seen before returns the earlier result instead of re-sending.
  - MetaTrader5 calls are serialized: the package isn't thread-safe.
  - An emergency stop pauses trading before closing anything; while paused,
    /api/trade refuses every order. The pause is saved to a file (HALT_FILE,
    default %LOCALAPPDATA%/GoldDesk/bridge.halt), so it survives a restart,
    and only /api/resume lifts it.
  - Positions, closes and history only ever cover ALLOWED_SYMBOLS.

Run:  python python_bridge/main.py     (see python_bridge/README.md)
"""

from __future__ import annotations

import hmac
import json
import os
import sys
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

import MetaTrader5 as mt5
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field, model_validator

# ---------------------------------------------------------------------------
# Configuration: environment variables, or python_bridge/.env (KEY=value lines)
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
# 127.0.0.1 unless set: this service places real orders. Anything else needs TLS (see __main__).
HOST = os.environ.get("BRIDGE_HOST", "127.0.0.1").strip() or "127.0.0.1"
SSL_CERTFILE = os.environ.get("BRIDGE_SSL_CERTFILE", "").strip() or None
SSL_KEYFILE = os.environ.get("BRIDGE_SSL_KEYFILE", "").strip() or None
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
PORT = int(os.environ.get("BRIDGE_PORT", "8000"))
ALLOWED_SYMBOLS = {s.strip() for s in os.environ.get("ALLOWED_SYMBOLS", "XAUUSD").split(",") if s.strip()}
MAX_ORDER_LOTS = float(os.environ.get("MAX_ORDER_LOTS", "1"))
ALLOW_REAL_ACCOUNT = os.environ.get("ALLOW_REAL_ACCOUNT", "false").strip().lower() == "true"
# Max slippage for market orders, in points (gold: 1 point = 0.01, so 50 = $0.50).
MAX_DEVIATION_POINTS = int(os.environ.get("MAX_DEVIATION_POINTS", "50"))
# Emergency closes accept more slippage: getting out matters more than the price.
CLOSE_DEVIATION_POINTS = int(os.environ.get("CLOSE_DEVIATION_POINTS", "300"))
MAGIC = 790079  # tags every order from this app
MT5_PATH = os.environ.get("MT5_PATH") or None  # optional: path to terminal64.exe

# Close retries: the price moved between reading the tick and sending.
RETRY_RETCODES = {10004, 10020, 10021}  # requote, price changed, off quotes
SUCCESS_RETCODES = {
    mt5.TRADE_RETCODE_DONE,  # 10009 executed
    mt5.TRADE_RETCODE_PLACED,  # 10008 pending order placed
    mt5.TRADE_RETCODE_DONE_PARTIAL,  # 10010 partially filled
}
ACCOUNT_MODES = {
    mt5.ACCOUNT_TRADE_MODE_DEMO: "demo",
    mt5.ACCOUNT_TRADE_MODE_CONTEST: "contest",
    mt5.ACCOUNT_TRADE_MODE_REAL: "real",
}
# SYMBOL_FILLING_* and SYMBOL_EXPIRATION_* are bit flags on symbol_info.
FILLING_FOK, FILLING_IOC = 1, 2
EXPIRATION_SPECIFIED = 4

_lock = threading.RLock()
_recent: dict[str, tuple[float, dict]] = {}  # client_id -> (time, response)
RECENT_TTL = 24 * 3600

# Emergency-stop pause. Kept in memory and in a file, so a bridge restart stays paused.
# A halt file that can't be read counts as paused: when in doubt, don't trade.
# The file lives outside the project by default (%LOCALAPPDATA%/GoldDesk), because a
# synced folder (OneDrive) can lock, conflict on or delete it. HALT_FILE overrides it.
def _default_halt_file() -> Path:
    local = os.environ.get("LOCALAPPDATA")
    return Path(local) / "GoldDesk" / "bridge.halt" if local else Path(__file__).with_name(".halt")


HALT_FILE = Path(os.environ.get("HALT_FILE") or _default_halt_file())


def _load_halt() -> Optional[dict]:
    if not HALT_FILE.exists():
        return None
    try:
        data = json.loads(HALT_FILE.read_text(encoding="utf-8"))
        return {"since": data.get("since"), "reason": data.get("reason"), "persisted": True}
    except (OSError, ValueError, AttributeError):
        return {"since": None, "reason": f"The pause file ({HALT_FILE}) couldn't be read.", "persisted": True}


_halt: Optional[dict] = _load_halt()


def halt_view() -> dict:
    if _halt is None:
        return {"halted": False, "since": None, "reason": None, "persisted": True}
    return {"halted": True, "since": _halt.get("since"), "reason": _halt.get("reason"), "persisted": _halt["persisted"]}


def _save_halt(state: dict) -> bool:
    """Write atomically: a crash mid-write can't leave a half file (which would count as paused anyway)."""
    try:
        HALT_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = HALT_FILE.with_name(HALT_FILE.name + ".tmp")
        tmp.write_text(json.dumps({"since": state["since"], "reason": state["reason"]}), encoding="utf-8")
        os.replace(tmp, HALT_FILE)
        return True
    except OSError as exc:
        print(f"WARNING: trading is paused, but the pause couldn't be saved to {HALT_FILE} ({exc}). "
              "A restart would lift it.", file=sys.stderr)
        return False


def set_halt(reason: str) -> dict:
    """Pause trading (idempotent: an existing pause keeps its time and reason; an unsaved one is saved again)."""
    global _halt
    if _halt is None:
        _halt = {"since": datetime.now(tz=timezone.utc).isoformat(), "reason": reason, "persisted": False}
    if not _halt["persisted"]:
        _halt["persisted"] = _save_halt(_halt)
    return halt_view()


def clear_halt() -> dict:
    global _halt
    try:
        HALT_FILE.unlink(missing_ok=True)
    except OSError as exc:
        # Can't remove the file: stay paused, or a restart would silently re-pause anyway.
        raise fail(500, "RESUME_FAILED", f"Couldn't remove {HALT_FILE} ({exc}). Delete it by hand.")
    _halt = None
    return halt_view()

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
app = FastAPI(title="Gold Desk MT5 bridge", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def require_token(authorization: str = Header(default=""), x_bridge_token: str = Header(default="")) -> None:
    """Constant-time check of the shared secret: "Authorization: Bearer <token>", or the older
    X-Bridge-Token header. An empty BRIDGE_TOKEN never matches (startup refuses it anyway)."""
    bearer = authorization[7:].strip() if authorization[:7].lower() == "bearer " else ""
    given = bearer or x_bridge_token
    if not BRIDGE_TOKEN or not hmac.compare_digest(given.encode(), BRIDGE_TOKEN.encode()):
        raise HTTPException(status_code=401, detail="Missing or wrong token (Authorization: Bearer <BRIDGE_TOKEN>).")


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


def iso(ts: int | float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


# MT5 stamps ticks in the broker's server time (often UTC+2, UTC+3 in summer), not UTC.
# A tick's age can't be told from its timestamp alone (a weekend tick is days old), so
# the offset is learned only from ticks that move forward between two reads at most
# 2 minutes apart, and only once two such moves at least 30 s apart agree. A single
# late tick (e.g. Friday's close arriving when the terminal reconnects on Saturday)
# can't teach it a wrong value. It's saved to a file so a weekend restart keeps it.
# BROKER_UTC_OFFSET_HOURS overrides it.
OFFSET_FILE = Path(__file__).with_name(".server_offset")
_offset_override = os.environ.get("BROKER_UTC_OFFSET_HOURS")
_server_offset: Optional[int] = None
_last_tick: Optional[tuple[float, float]] = None  # (tick time, when we read it)
_candidate: Optional[tuple[int, float]] = None  # (offset seen once, when)
# When the bridge last saw the tick change, on this PC's clock (no broker time involved).
_watch_since = time.time()
_tick_changed_at: Optional[float] = None


def quiet_seconds() -> int:
    """How long the price has been unchanged, as observed by this bridge (a lower bound)."""
    return int(time.time() - (_tick_changed_at or _watch_since))

if _offset_override not in (None, ""):
    _server_offset = int(round(float(_offset_override) * 3600))
elif OFFSET_FILE.is_file():
    try:
        _server_offset = int(OFFSET_FILE.read_text().strip())
    except ValueError:
        _server_offset = None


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


def _sample_ticks(stop: threading.Event) -> None:
    """Background: read the gold tick every 15 s so the offset is learned while the market is open."""
    while not stop.wait(15):
        with _lock:
            try:
                connect()
                for symbol in ALLOWED_SYMBOLS:
                    if mt5.symbol_info(symbol) is not None:
                        mt5.symbol_select(symbol, True)
                        tick = mt5.symbol_info_tick(symbol)
                        if tick is not None:
                            server_offset(tick.time_msc)
                        break
            except Exception:  # the next sample retries; never let the sampler die
                pass


def symbol_ready(symbol: str):
    """symbol_info for an allowed symbol, made visible in Market Watch so it has ticks."""
    if symbol not in ALLOWED_SYMBOLS:
        raise fail(403, "SYMBOL_NOT_ALLOWED", f"{symbol} isn't in ALLOWED_SYMBOLS ({', '.join(sorted(ALLOWED_SYMBOLS))}).")
    info = mt5.symbol_info(symbol)
    if info is None:
        raise fail(404, "SYMBOL_NOT_FOUND", f"Your broker doesn't list {symbol}.")
    if not info.visible:
        mt5.symbol_select(symbol, True)
        info = mt5.symbol_info(symbol)
    return info


def trading_block_reason(account, terminal) -> Optional[str]:
    """Why orders can't be sent right now, or None."""
    if not terminal.connected:
        return "The terminal isn't connected to the broker's server."
    if not terminal.trade_allowed:
        return "Algo Trading is switched off in the MT5 toolbar."
    if not account.trade_allowed:
        return "This account isn't allowed to trade (investor login?)."
    if not account.trade_expert:
        return "The broker doesn't allow automated trading on this account."
    if account.trade_mode == mt5.ACCOUNT_TRADE_MODE_REAL and not ALLOW_REAL_ACCOUNT:
        return "This is a REAL account. Set ALLOW_REAL_ACCOUNT=true to trade it."
    return None


def round_to(value: float, digits: int) -> float:
    return round(value + 0.0, digits)


def filling_for(info) -> int:
    """A filling mode this symbol supports for market deals, or the broker rejects the order."""
    if info.filling_mode & FILLING_FOK:
        return mt5.ORDER_FILLING_FOK
    if info.filling_mode & FILLING_IOC:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def utc_iso(server_seconds: float, offset: Optional[int]) -> Optional[str]:
    """A broker server-time timestamp as UTC ISO, or None while the offset is unknown."""
    if not server_seconds or offset is None:
        return None
    return iso(server_seconds - offset)


PENDING_KINDS = {
    mt5.ORDER_TYPE_BUY_LIMIT: ("buy", "limit"),
    mt5.ORDER_TYPE_SELL_LIMIT: ("sell", "limit"),
    mt5.ORDER_TYPE_BUY_STOP: ("buy", "stop"),
    mt5.ORDER_TYPE_SELL_STOP: ("sell", "stop"),
    mt5.ORDER_TYPE_BUY_STOP_LIMIT: ("buy", "stop_limit"),
    mt5.ORDER_TYPE_SELL_STOP_LIMIT: ("sell", "stop_limit"),
}
# Deposits and withdrawals.
TRANSFER_TYPES = {mt5.DEAL_TYPE_BALANCE}
DEAL_ENTRIES = {
    mt5.DEAL_ENTRY_IN: "in",
    mt5.DEAL_ENTRY_OUT: "out",
    mt5.DEAL_ENTRY_INOUT: "inout",
    mt5.DEAL_ENTRY_OUT_BY: "out_by",
}


def allowed_positions() -> list:
    return [p for p in (mt5.positions_get() or ()) if p.symbol in ALLOWED_SYMBOLS]


def allowed_pending_orders() -> list:
    return [o for o in (mt5.orders_get() or ()) if o.symbol in ALLOWED_SYMBOLS and o.type in PENDING_KINDS]


def deal_amount(d) -> float:
    return d.profit + d.swap + d.commission + getattr(d, "fee", 0.0)


def deals_since(utc_start: float) -> tuple[list, bool]:
    """Deals from utc_start until now, with their UTC times. MT5 reads and stamps history in the
    broker's server time; until the offset is known, the window is widened and taken as UTC
    (so it's approximate, flagged by the second value)."""
    offset = _server_offset
    known = offset is not None
    off = offset if known else 0
    margin = 0 if known else 14 * 3600
    frm = datetime.fromtimestamp(utc_start + off - margin, tz=timezone.utc)
    to = datetime.fromtimestamp(time.time() + off + 15 * 3600, tz=timezone.utc)
    out = []
    for d in mt5.history_deals_get(frm, to) or ():
        t = d.time_msc / 1000 - off
        if t >= utc_start:
            out.append((t, d))
    out.sort(key=lambda x: x[0])
    return out, not known


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/status", dependencies=[Depends(require_token)])
def status():
    with _lock:
        try:
            connect()
        except HTTPException as exc:
            return {"connected": False, "message": exc.detail["message"], "halt": halt_view()}
        terminal, account = mt5.terminal_info(), mt5.account_info()
        if account is None:
            return {"connected": False, "message": "The terminal isn't logged in to an account.", "halt": halt_view()}
        reason = trading_block_reason(account, terminal)
        return {
            "connected": True,
            "account": {
                "login": account.login,
                "server": account.server,
                "currency": account.currency,
                "balance": account.balance,
                "equity": account.equity,
                "margin_free": account.margin_free,
                "mode": ACCOUNT_MODES.get(account.trade_mode, "unknown"),
            },
            "terminal": {"build": terminal.build, "algo_trading": terminal.trade_allowed, "connected": terminal.connected},
            "trading_enabled": reason is None,
            "message": reason or "Ready to trade.",
            "limits": {"allowed_symbols": sorted(ALLOWED_SYMBOLS), "max_order_lots": MAX_ORDER_LOTS},
            "halt": halt_view(),
        }


@app.get("/api/price", dependencies=[Depends(require_token)])
def price(symbol: str = Query(default="XAUUSD", max_length=32)):
    with _lock:
        connect()
        info = symbol_ready(symbol)
        tick = mt5.symbol_info_tick(symbol)
        if tick is None or tick.bid <= 0 or tick.ask <= 0:
            raise fail(503, "NO_PRICE", f"No live price for {symbol} yet (market closed, or still loading).")
        offset = server_offset(tick.time_msc)
        utc = None if offset is None else tick.time_msc / 1000 - offset
        return {
            "symbol": symbol,
            "bid": tick.bid,
            "ask": tick.ask,
            "time": iso(utc) if utc is not None else None,
            # Seconds since the last tick, once the server's UTC offset is known.
            "age_seconds": None if utc is None else max(0, int(time.time() - utc)),
            "server_utc_offset_hours": None if offset is None else offset / 3600,
            # Seconds the price has been unchanged as seen by the bridge; large = market closed.
            "quiet_seconds": quiet_seconds(),
            "spec": {
                "digits": info.digits,
                "point": info.point,
                "volume_min": info.volume_min,
                "volume_max": info.volume_max,
                "volume_step": info.volume_step,
                "contract_size": info.trade_contract_size,
                "stops_level": info.trade_stops_level,
                "freeze_level": info.trade_freeze_level,
                "trade_mode": info.trade_mode,
            },
        }


class TradeRequest(BaseModel):
    client_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,40}$", description="Caller's unique id; repeats are not re-sent.")
    type: Literal["buy", "sell", "buy_limit", "sell_limit"]
    symbol: str = Field(default="XAUUSD", max_length=32)
    volume: float = Field(gt=0)
    price: Optional[float] = Field(default=None, gt=0, description="Required for limit orders; ignored for market.")
    sl: float = Field(gt=0, description="Stop loss: required, orders are never sent unprotected.")
    tp: float = Field(gt=0, description="Take profit: required.")
    expiration: Optional[int] = Field(default=None, description="Limit orders: UTC UNIX seconds when it cancels.")
    dry_run: bool = Field(default=False, description="Run order_check only; nothing is sent.")

    @model_validator(mode="after")
    def _limit_needs_price(self):
        if self.type.endswith("_limit") and self.price is None:
            raise ValueError("Limit orders need a price.")
        return self


@app.post("/api/trade", dependencies=[Depends(require_token)])
def trade(req: TradeRequest):
    with _lock:
        now = time.time()
        for key in [k for k, (t, _) in _recent.items() if now - t > RECENT_TTL]:
            del _recent[key]
        if not req.dry_run and req.client_id in _recent:
            return {**_recent[req.client_id][1], "duplicate": True}
        if _halt is not None:
            raise fail(409, "TRADING_HALTED", "Trading is paused by an emergency stop. Resume it on the dashboard first.")

        connect()
        terminal, account = mt5.terminal_info(), mt5.account_info()
        if account is None:
            raise fail(503, "NOT_LOGGED_IN", "The terminal isn't logged in to an account.")
        reason = trading_block_reason(account, terminal)
        if reason:
            raise fail(409, "TRADING_DISABLED", reason)

        info = symbol_ready(req.symbol)
        tick = mt5.symbol_info_tick(req.symbol)
        if tick is None or tick.bid <= 0 or tick.ask <= 0:
            raise fail(503, "NO_PRICE", f"No live price for {req.symbol} (market closed?).")

        # Volume: within our cap and the symbol's rules.
        steps = req.volume / info.volume_step
        if req.volume > MAX_ORDER_LOTS:
            raise fail(422, "VOLUME_TOO_LARGE", f"Max {MAX_ORDER_LOTS} lot per order (MAX_ORDER_LOTS).")
        if req.volume < info.volume_min or req.volume > info.volume_max or abs(steps - round(steps)) > 1e-6:
            raise fail(422, "VOLUME_INVALID", f"Volume must be {info.volume_min}–{info.volume_max} in steps of {info.volume_step}.")

        digits, point = info.digits, info.point
        buy = req.type in ("buy", "buy_limit")
        market = req.type in ("buy", "sell")
        entry = (tick.ask if buy else tick.bid) if market else round_to(req.price, digits)
        sl, tp = round_to(req.sl, digits), round_to(req.tp, digits)

        # Sides: stop below / target above for buys, mirrored for sells, and clear of the live quote.
        min_gap = max(info.trade_stops_level, info.trade_freeze_level) * point
        if buy:
            if not market and entry >= tick.ask:
                raise fail(422, "PRICE_INVALID", "A buy limit must be below the current ask.")
            if not (sl < entry - min_gap and sl < tick.bid - min_gap and tp > entry + min_gap):
                raise fail(422, "STOPS_INVALID", "Stop loss must be below and take profit above the entry, clear of the live price.")
        else:
            if not market and entry <= tick.bid:
                raise fail(422, "PRICE_INVALID", "A sell limit must be above the current bid.")
            if not (sl > entry + min_gap and sl > tick.ask + min_gap and tp < entry - min_gap):
                raise fail(422, "STOPS_INVALID", "Stop loss must be above and take profit below the entry, clear of the live price.")

        request = {
            "action": mt5.TRADE_ACTION_DEAL if market else mt5.TRADE_ACTION_PENDING,
            "symbol": req.symbol,
            "volume": float(req.volume),
            "type": {
                "buy": mt5.ORDER_TYPE_BUY,
                "sell": mt5.ORDER_TYPE_SELL,
                "buy_limit": mt5.ORDER_TYPE_BUY_LIMIT,
                "sell_limit": mt5.ORDER_TYPE_SELL_LIMIT,
            }[req.type],
            "price": entry,
            "sl": sl,
            "tp": tp,
            "magic": MAGIC,
            "comment": f"GoldDesk {req.client_id[:12]}",  # MT5 keeps up to 31 characters
        }
        if market:
            request["deviation"] = MAX_DEVIATION_POINTS
            request["type_filling"] = filling_for(info)
        else:
            request["type_filling"] = mt5.ORDER_FILLING_RETURN
            # MT5 reads expiration in the broker's server time, not UTC.
            offset = server_offset(tick.time_msc)
            if req.expiration and info.expiration_mode & EXPIRATION_SPECIFIED and offset is not None:
                request["type_time"] = mt5.ORDER_TIME_SPECIFIED
                request["expiration"] = int(req.expiration) + offset
            else:
                # Unknown offset or unsupported: good-till-cancelled, reported back to the caller.
                request["type_time"] = mt5.ORDER_TIME_GTC

        check = mt5.order_check(request)
        if check is None:
            code, msg = mt5.last_error()
            raise fail(502, "CHECK_FAILED", f"MT5 couldn't check the order ({code}: {msg}).")
        check_info = {
            "retcode": check.retcode,
            "comment": check.comment,
            "margin": check.margin,
            "margin_free_after": check.margin_free,
            "balance": check.balance,
        }
        if check.retcode != 0:
            raise fail(422, "CHECK_REJECTED", f"MT5 rejected the order: {check.comment} ({check.retcode}).")
        if req.dry_run:
            return {"ok": True, "status": "checked", "dry_run": True, "request": request, "check": check_info}

        result = mt5.order_send(request)
        if result is None:
            code, msg = mt5.last_error()
            # The request didn't reach the trade server; nothing was placed.
            response = {"ok": False, "status": "failed", "uncertain": False, "message": f"MT5 didn't send the order ({code}: {msg}).", "check": check_info}
        elif result.retcode in SUCCESS_RETCODES:
            response = {
                "ok": True,
                "status": "placed",
                "retcode": result.retcode,
                "message": result.comment or "Order placed.",
                "order": result.order,
                "deal": result.deal,
                "volume": result.volume,
                "price": result.price,
                "check": check_info,
            }
        else:
            response = {
                "ok": False,
                "status": "rejected",
                "retcode": result.retcode,
                "message": f"Broker rejected the order: {result.comment} ({result.retcode}).",
                "check": check_info,
            }
        _recent[req.client_id] = (now, response)
        return response


@app.get("/api/positions", dependencies=[Depends(require_token)])
def positions():
    with _lock:
        connect()
        account = mt5.account_info()
        if account is None:
            raise fail(503, "NOT_LOGGED_IN", "The terminal isn't logged in to an account.")
        offset = _server_offset
        open_positions = [
            {
                "ticket": str(p.ticket),
                "symbol": p.symbol,
                "side": "buy" if p.type == mt5.POSITION_TYPE_BUY else "sell",
                "volume": p.volume,
                "open_price": p.price_open,
                "current_price": p.price_current,
                "sl": p.sl or None,
                "tp": p.tp or None,
                "profit": round(p.profit + p.swap, 2),
                "opened_at": utc_iso(p.time_msc / 1000, offset),
                "from_app": p.magic == MAGIC,
            }
            for p in allowed_positions()
        ]
        pending = [
            {
                "ticket": str(o.ticket),
                "symbol": o.symbol,
                "side": PENDING_KINDS[o.type][0],
                "kind": PENDING_KINDS[o.type][1],
                "volume": o.volume_current,
                "price": o.price_open,
                "sl": o.sl or None,
                "tp": o.tp or None,
                "placed_at": utc_iso(o.time_setup_msc / 1000, offset),
                "expires_at": utc_iso(o.time_expiration, offset),
                "from_app": o.magic == MAGIC,
            }
            for o in allowed_pending_orders()
        ]
        # Today for the whole account: closed deals since 00:00 UTC plus what's open now.
        # Floating comes from the positions, not equity - balance: equity includes broker
        # credit, which would hide a loss. Credit never moves the balance.
        day_start = int(time.time() // 86400 * 86400)
        today, approximate = deals_since(day_start)
        realized = sum(deal_amount(d) for _, d in today if d.type not in TRANSFER_TYPES and d.type != mt5.DEAL_TYPE_CREDIT)
        transfers = sum(deal_amount(d) for _, d in today if d.type in TRANSFER_TYPES)
        floating = sum(p.profit + p.swap for p in (mt5.positions_get() or ()))
        start_balance = account.balance - realized - transfers
        # What today's % is measured against: the start-of-day balance plus deposits and
        # withdrawals made BEFORE the day's first trade. So an account opened and funded today
        # (start balance 0) is measured against its deposit, while money added after trading
        # began can't dilute a loss already taken.
        base_balance = start_balance
        for _, d in today:
            if d.type in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL):
                break
            if d.type in TRANSFER_TYPES:
                base_balance += deal_amount(d)
        total = realized + floating
        return {
            "currency": account.currency,
            "mode": ACCOUNT_MODES.get(account.trade_mode, "unknown"),
            "balance": account.balance,
            "equity": account.equity,
            "positions": open_positions,
            "orders": pending,
            "today": {
                "realized": round(realized, 2),
                "floating": round(floating, 2),
                "total": round(total, 2),
                # None when there's nothing to measure against: a daily limit then refuses orders.
                "percent": round(total / base_balance * 100, 3) if base_balance > 0 else None,
                "start_balance": round(start_balance, 2),
                "base_balance": round(base_balance, 2),
                "since": iso(day_start),
                "approximate": approximate,
            },
            "halt": halt_view(),
            "time": iso(time.time()),
        }


@app.get("/api/deals", dependencies=[Depends(require_token)])
def deals(days: int = Query(default=90, ge=1, le=366)):
    with _lock:
        connect()
        account = mt5.account_info()
        if account is None:
            raise fail(503, "NOT_LOGGED_IN", "The terminal isn't logged in to an account.")
        window, approximate = deals_since(time.time() - days * 86400)
        out = []
        for t, d in window:
            if d.type in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL):
                kind = "trade"
            elif d.type in TRANSFER_TYPES:
                kind = "balance"  # deposits and withdrawals: not gains or losses
            elif d.type == mt5.DEAL_TYPE_CREDIT:
                kind = "credit"  # broker credit: doesn't move the balance at all
            else:
                kind = "other"  # charges, corrections, commissions: they do change performance
            out.append({
                "time": iso(t),
                "kind": kind,
                "symbol": d.symbol,
                "entry": DEAL_ENTRIES.get(d.entry, "other"),
                "amount": round(deal_amount(d), 2),
                "from_app": d.magic == MAGIC,
            })
        return {"currency": account.currency, "balance": account.balance, "approximate": approximate, "deals": out}


class CloseAllRequest(BaseModel):
    client_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,40}$")
    reason: str = Field(default="Emergency stop from the dashboard.", max_length=200)
    dry_run: bool = Field(default=False, description="Only check the closes; nothing is sent and trading isn't paused.")


INVALID_FILL = 10030  # the broker doesn't accept this filling mode


def _close_position(p, dry_run: bool) -> dict:
    """Close one position at market. Re-reads the position after every send, so a partial
    fill gets its remaining volume closed too; retries when the price moved, and tries the
    other filling modes if the broker rejects one. Up to 6 sends."""
    result = {"ticket": str(p.ticket), "kind": "position", "ok": False, "message": ""}
    info = mt5.symbol_info(p.symbol)
    if info is None:
        result["message"] = f"{p.symbol} isn't available."
        return result
    buy = p.type == mt5.POSITION_TYPE_BUY
    first = filling_for(info)
    fillings = [first] + [f for f in (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC, mt5.ORDER_FILLING_RETURN) if f != first]
    fill = 0
    sent_any = False
    profit: Optional[float] = None
    for _attempt in range(6):
        if dry_run:
            volume = p.volume
        else:
            current = mt5.positions_get(ticket=p.ticket) or ()
            if not current:
                break  # gone: closed (by us, or by its stop/target meanwhile)
            volume = current[0].volume
        tick = mt5.symbol_info_tick(p.symbol)
        if tick is None or tick.bid <= 0 or tick.ask <= 0:
            result["message"] = "No live price (market closed?)."
            return result
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": p.symbol,
            "volume": float(volume),
            "type": mt5.ORDER_TYPE_SELL if buy else mt5.ORDER_TYPE_BUY,
            "position": p.ticket,
            "price": tick.bid if buy else tick.ask,
            "deviation": CLOSE_DEVIATION_POINTS,
            "magic": MAGIC,
            "comment": "GoldDesk stop",
            "type_filling": fillings[fill],
        }
        if dry_run:
            check = mt5.order_check(request)
            ok = check is not None and check.retcode == 0
            result.update(ok=ok, price=request["price"], message="Would close." if ok else f"MT5 would reject the close: {getattr(check, 'comment', 'no answer')}.")
            return result
        sent = mt5.order_send(request)
        if sent is None:
            code, msg = mt5.last_error()
            result["message"] = f"MT5 didn't send the close ({code}: {msg})."
            return result
        if sent.retcode in SUCCESS_RETCODES:
            sent_any = True
            result["price"] = sent.price
            try:
                closing = mt5.history_deals_get(ticket=sent.deal) or ()
                if closing:
                    profit = (profit or 0.0) + deal_amount(closing[0])
            except Exception:
                pass
            continue  # re-read: a partial fill leaves volume to close
        result["message"] = f"Broker rejected the close: {sent.comment} ({sent.retcode})."
        if sent.retcode == INVALID_FILL and fill + 1 < len(fillings):
            fill += 1
            continue
        if sent.retcode not in RETRY_RETCODES:
            return result
    still = mt5.positions_get(ticket=p.ticket) or ()
    if still:
        if sent_any:
            result["message"] = f"Only partly closed: {still[0].volume} lot still open."
        return result
    result.update(ok=True, message="Closed." if sent_any else "Already closed.")
    if profit is not None:
        result["profit"] = round(profit, 2)
    return result


def _cancel_order(o, dry_run: bool) -> dict:
    result = {"ticket": str(o.ticket), "kind": "order", "ok": False, "message": ""}
    if dry_run:
        result.update(ok=True, message="Would cancel.")
        return result
    sent = mt5.order_send({"action": mt5.TRADE_ACTION_REMOVE, "order": o.ticket})
    if sent is None:
        code, msg = mt5.last_error()
        result["message"] = f"MT5 didn't send the cancel ({code}: {msg})."
    elif sent.retcode in SUCCESS_RETCODES:
        result.update(ok=True, message="Cancelled.")
    else:
        result["message"] = f"Broker rejected the cancel: {sent.comment} ({sent.retcode})."
    return result


@app.post("/api/close-all", dependencies=[Depends(require_token)])
def close_all(req: CloseAllRequest):
    with _lock:
        now = time.time()
        for key in [k for k, (t, _) in _recent.items() if now - t > RECENT_TTL]:
            del _recent[key]

        # Pause first: whatever happens below, no new order goes out until /api/resume.
        halt = halt_view() if req.dry_run else set_halt(req.reason)
        try:
            connect()
        except HTTPException as exc:
            if req.dry_run:
                raise
            raise fail(503, "TERMINAL_UNAVAILABLE", f"Trading is paused, but nothing could be closed: {exc.detail['message']}")
        terminal, account = mt5.terminal_info(), mt5.account_info()
        if account is None:
            raise fail(503, "NOT_LOGGED_IN", "Trading is paused, but the terminal isn't logged in, so nothing could be closed.")
        orders = allowed_pending_orders()
        # A repeated key returns the earlier result only when nothing is left open; otherwise
        # it runs again (closing twice is harmless: closed positions are simply gone).
        if not req.dry_run and req.client_id in _recent and not orders and not allowed_positions():
            return {**_recent[req.client_id][1], "halt": halt_view(), "duplicate": True}
        reason = trading_block_reason(account, terminal)
        if reason:
            response = {
                "ok": False,
                "halt": halt,
                "results": [],
                "remaining": len(orders) + len(allowed_positions()),
                "message": f"Trading is paused, but nothing could be closed: {reason} Close them in MT5 directly.",
            }
        else:
            # Pending orders first, so none can fill while the positions are being closed.
            results = [_cancel_order(o, req.dry_run) for o in orders]
            # Positions are read after the cancels: an order that filled in the meantime is a
            # position now. A second pass catches any that filled during the closes.
            seen: set = set()
            for _pass in range(1 if req.dry_run else 2):
                for p in allowed_positions():
                    if p.ticket not in seen:
                        seen.add(p.ticket)
                        results.append(_close_position(p, req.dry_run))
            remaining = len(orders) + len(seen) if req.dry_run else len(allowed_pending_orders()) + len(allowed_positions())
            if req.dry_run:
                message = "Checked only: nothing was sent."
            elif remaining == 0:
                message = "Everything is closed and trading is paused."
            else:
                message = f"Trading is paused, but {remaining} still open. Check MT5 and close them there."
            response = {"ok": remaining == 0 or req.dry_run, "halt": halt, "results": results, "remaining": remaining, "message": message}
        if not req.dry_run:
            _recent[req.client_id] = (now, response)
        return response


class CloseRequest(BaseModel):
    ticket: str = Field(pattern=r"^[0-9]{1,20}$", description="The position's ticket.")
    client_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,40}$", description="Caller's unique id; a repeat returns the first result.")
    dry_run: bool = Field(default=False, description="Only check the close; nothing is sent.")


@app.post("/api/close", dependencies=[Depends(require_token)])
def close_one(req: CloseRequest):
    """Close one position at market (allowed symbols only). Works while trading is paused:
    the pause stops new orders, never a way out. Same routine as the emergency stop
    (partial fills re-closed, requotes retried, other filling modes tried)."""
    with _lock:
        now = time.time()
        for key in [k for k, (t, _) in _recent.items() if now - t > RECENT_TTL]:
            del _recent[key]
        if not req.dry_run and req.client_id in _recent:
            return {**_recent[req.client_id][1], "duplicate": True}
        connect()
        terminal, account = mt5.terminal_info(), mt5.account_info()
        if account is None:
            raise fail(503, "NOT_LOGGED_IN", "The terminal isn't logged in to a trading account.")
        position = next((p for p in allowed_positions() if str(p.ticket) == req.ticket), None)
        if position is None:
            raise fail(404, "NOT_FOUND", f"No open position #{req.ticket} on {', '.join(sorted(ALLOWED_SYMBOLS))}. It may have closed already.")
        reason = trading_block_reason(account, terminal)
        if reason:
            raise fail(409, "TRADING_DISABLED", f"Can't close: {reason}")
        result = _close_position(position, req.dry_run)
        response = {**result, "message": result["message"] if not req.dry_run else f"Checked only: {result['message']}"}
        if not req.dry_run:
            _recent[req.client_id] = (now, response)
        return response


@app.post("/api/resume", dependencies=[Depends(require_token)])
def resume():
    with _lock:
        return {"halt": clear_halt()}


if __name__ == "__main__":
    # Through a tunnel, this token is all that stands between the internet and your account.
    if len(BRIDGE_TOKEN) < 32:
        sys.exit(
            "BRIDGE_TOKEN is missing or too short (min 32 characters).\n"
            "Generate one:  python -c \"import secrets; print(secrets.token_urlsafe(32))\"\n"
            "Set it here and as MT5_BRIDGE_TOKEN in .env.local and in Vercel."
        )
    if HOST not in LOOPBACK and not (SSL_CERTFILE and SSL_KEYFILE):
        sys.exit(
            f"BRIDGE_HOST={HOST} would expose the bridge to the network in plain HTTP, so the token\n"
            "could be read on the way. Either keep BRIDGE_HOST=127.0.0.1 and use a tunnel (ngrok,\n"
            "Cloudflare Tunnel: no open port needed), or set BRIDGE_SSL_CERTFILE and BRIDGE_SSL_KEYFILE\n"
            "to a certificate that browsers trust (Vercel rejects self-signed ones)."
        )
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT, log_level="info", ssl_certfile=SSL_CERTFILE, ssl_keyfile=SSL_KEYFILE)

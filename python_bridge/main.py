"""
Gold Desk MT5 bridge: a small local HTTP service between the Next.js app and
the MetaTrader 5 terminal running on this machine.

    GET  /api/status   terminal + account state, and whether trading is allowed
    GET  /api/price    live bid/ask and contract rules for a symbol (default XAUUSD)
    POST /api/trade    validate and send one order (or only check it, dry_run=true)

Safety
  - Listens on 127.0.0.1 only and requires the X-Bridge-Token header on every
    request. No CORS, so web pages can't call it; only the Next.js server does.
  - Refuses to trade a REAL account unless ALLOW_REAL_ACCOUNT=true.
  - Only symbols in ALLOWED_SYMBOLS, at most MAX_ORDER_LOTS per order, and
    every order must carry a stop loss and a take profit.
  - Every order is checked with mt5.order_check() before mt5.order_send().
  - A client_id seen before returns the earlier result instead of re-sending.
  - MetaTrader5 calls are serialized: the package isn't thread-safe.

Run:  python python_bridge/main.py     (see python_bridge/README.md)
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
HOST = "127.0.0.1"  # never 0.0.0.0: this service places real orders
PORT = int(os.environ.get("BRIDGE_PORT", "8000"))
ALLOWED_SYMBOLS = {s.strip() for s in os.environ.get("ALLOWED_SYMBOLS", "XAUUSD").split(",") if s.strip()}
MAX_ORDER_LOTS = float(os.environ.get("MAX_ORDER_LOTS", "1"))
ALLOW_REAL_ACCOUNT = os.environ.get("ALLOW_REAL_ACCOUNT", "false").strip().lower() == "true"
# Max slippage for market orders, in points (gold: 1 point = 0.01, so 50 = $0.50).
MAX_DEVIATION_POINTS = int(os.environ.get("MAX_DEVIATION_POINTS", "50"))
MAGIC = 790079  # tags every order from this app
MT5_PATH = os.environ.get("MT5_PATH") or None  # optional: path to terminal64.exe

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


def require_token(x_bridge_token: str = Header(default="")) -> None:
    """Constant-time check of the shared secret."""
    if not hmac.compare_digest(x_bridge_token.encode(), BRIDGE_TOKEN.encode()):
        raise HTTPException(status_code=401, detail="Missing or wrong X-Bridge-Token.")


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


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/status", dependencies=[Depends(require_token)])
def status():
    with _lock:
        try:
            connect()
        except HTTPException as exc:
            return {"connected": False, "message": exc.detail["message"]}
        terminal, account = mt5.terminal_info(), mt5.account_info()
        if account is None:
            return {"connected": False, "message": "The terminal isn't logged in to an account."}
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
            # Pick a filling mode this symbol supports, or the broker rejects the order.
            if info.filling_mode & FILLING_FOK:
                request["type_filling"] = mt5.ORDER_FILLING_FOK
            elif info.filling_mode & FILLING_IOC:
                request["type_filling"] = mt5.ORDER_FILLING_IOC
            else:
                request["type_filling"] = mt5.ORDER_FILLING_RETURN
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


if __name__ == "__main__":
    # Through a tunnel, this token is all that stands between the internet and your account.
    if len(BRIDGE_TOKEN) < 32:
        sys.exit(
            "BRIDGE_TOKEN is missing or too short (min 32 characters).\n"
            "Generate one:  python -c \"import secrets; print(secrets.token_urlsafe(32))\"\n"
            "Set it here and as MT5_BRIDGE_TOKEN in .env.local and in Vercel."
        )
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT, log_level="info")

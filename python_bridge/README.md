# Gold Desk MT5 bridge

A small local service between the Next.js app and the MetaTrader 5 terminal on this machine. Windows only (the `MetaTrader5` package is).

## Run it

```powershell
pip install -r python_bridge/requirements.txt
copy python_bridge\.env.example python_bridge\.env   # then set BRIDGE_TOKEN (see the file)
python python_bridge/main.py                        # listens on http://127.0.0.1:8000
```

Before starting, open MetaTrader 5, log in, and switch on **Algo Trading** in the toolbar. In the Next.js `.env.local`, set `MT5_BRIDGE_TOKEN` to the same value as `BRIDGE_TOKEN`, and list your sign-in email in `TRADING_ALLOWED_EMAILS`.

## Using it from Vercel (tunnel)

Vercel runs the website in the cloud and can't see `127.0.0.1` on your PC. A tunnel gives the bridge a fixed public **https** address that forwards to `127.0.0.1:8000`. The bridge itself still listens only locally, and every request still needs the token.

Recommended: **ngrok with its free static domain** (no domain to buy, and the address never changes).

1. Create a free account at [ngrok.com](https://ngrok.com). Under **Domains**, note your free static domain (e.g. `your-name.ngrok-free.app`). Under **Your Authtoken**, copy the token.
2. Install and log in once:
   ```powershell
   winget install ngrok.ngrok
   ngrok config add-authtoken <your-ngrok-authtoken>
   ```
3. In `python_bridge/.env`, add `NGROK_URL=https://your-name.ngrok-free.app`.
4. Open MT5 (logged in, Algo Trading on), then double-click **`python_bridge/start-bridge.bat`**. It opens two windows: the bridge, and the tunnel.
5. In Vercel, set `MT5_BRIDGE_URL` to the same `https://…ngrok-free.app` address (Production only).

Check it from any terminal: `curl https://your-name.ngrok-free.app/api/status` must answer **401** (no token). That proves the tunnel reaches the bridge and the bridge refuses strangers.

**Alternative: Cloudflare Tunnel.** It's also free, but a fixed address needs a domain on Cloudflare. If you have one: `cloudflared tunnel login`, `cloudflared tunnel create golddesk`, `cloudflared tunnel route dns golddesk mt5.your-domain.com`, then `cloudflared tunnel run --url http://127.0.0.1:8000 golddesk`. Quick tunnels (`cloudflared tunnel --url …`) get a new random address on every restart, which you would have to re-enter in Vercel each time.

**Keeping it up.** Trading works only while the PC is on and awake, MT5 is logged in, and both windows are open. When they aren't, the site keeps working as a signal dashboard and the Trade button says the bridge can't be reached. To run it 24/7, move MT5 and the bridge to a small Windows VPS (about $5–15/month; some brokers give one free) and run the same steps there. MetaQuotes' built-in "MQL5 VPS" can't run Python, so it won't work.

## Endpoints

Every request needs the header `X-Bridge-Token: <BRIDGE_TOKEN>`.

| Method | Path | What it does |
|---|---|---|
| GET | `/api/status` | Terminal and account state (`mode`: demo/real), and whether orders can be sent |
| GET | `/api/price?symbol=XAUUSD` | Live bid/ask, the symbol's contract rules, and how long the price has been unchanged |
| POST | `/api/trade` | Validate and send one order. `dry_run: true` runs `order_check` only. Refused while paused |
| GET | `/api/positions` | Open positions and pending orders on `ALLOWED_SYMBOLS`, today's account P&L (since 00:00 UTC), and the pause state |
| GET | `/api/deals?days=90` | Deals and balance operations for the last 1–366 days, for the dashboard's performance figures |
| POST | `/api/close-all` | Emergency stop: pause trading, cancel pending orders, then close every position at market. Body: `client_id` (a repeat returns the first result), optional `reason`, `dry_run` (checks the closes, sends nothing, doesn't pause) |
| POST | `/api/resume` | Lift the pause |

`POST /api/trade` body: `client_id` (8–40 letters, digits or dashes; a repeat returns the earlier result instead of re-sending), `type` (`buy`, `sell`, `buy_limit`, `sell_limit`), `symbol`, `volume`, `price` (limits only), `sl`, `tp` (both required), `expiration` (limits, UTC seconds), `dry_run`.

## Safety

- **Localhost only, token required.** It listens on 127.0.0.1 and has no CORS, so web pages can't call it. Only the Next.js server does: directly in development, or through the tunnel below when the site runs on Vercel. The token must be 32+ characters, because through a tunnel it is the only lock.
- **Demo by default:** a real-money account is refused until `ALLOW_REAL_ACCOUNT=true`.
- **Limits:** only `ALLOWED_SYMBOLS` (default `XAUUSD`; watch for look-alikes such as `GOLD` with a different contract size), at most `MAX_ORDER_LOTS`, stop loss and take profit required, stops checked against the live price and the broker's stop level.
- **Emergency stop:** `/api/close-all` pauses trading *before* closing anything, so even if a close fails no new order goes out.
  - The pause is saved to `%LOCALAPPDATA%\GoldDesk\bridge.halt` (outside OneDrive, which could lock or delete a synced file; `HALT_FILE` overrides it) and survives a restart. While it's there, `/api/trade` refuses everything, even `dry_run`. Only `/api/resume` (or deleting the file) lifts it; an unreadable file counts as paused. If the file can't be written, the answer says `persisted: false` and the dashboard warns you.
  - Pending orders are cancelled first. Positions are read after that, so an order that filled meanwhile is closed too, and a second pass catches fills during the closes.
  - Each close follows partial fills until the position is gone, retries on requotes, and tries the other filling modes if the broker rejects one (up to 6 sends). Closes accept up to `CLOSE_DEVIATION_POINTS` of slippage (default 300 = $3 on gold).
  - Repeating a `client_id` runs the stop again while anything is still open; once everything is closed it returns the earlier result.
  - Only `ALLOWED_SYMBOLS` are touched. A real-money account isn't touched either unless `ALLOW_REAL_ACCOUNT=true`; the pause still applies.
- **Order handling:** every order goes through `order_check` before `order_send`. The filling mode is picked from what the symbol supports. MT5 calls are serialized because the package isn't thread-safe.

## Broker time

MT5 stamps ticks in the broker's server time (often UTC+2, UTC+3 in summer), not UTC. The bridge learns the offset from live ticks while the market is open: two forward tick moves at least 30 s apart must agree, so a stale or late tick can't teach it a wrong value. It saves the offset to `.server_offset`. Until then, reported times are `null` and limit orders are good-till-cancelled instead of expiring. To set it by hand, use `BROKER_UTC_OFFSET_HOURS`. `order_check` doesn't know trading hours, so the app also refuses to trade when the price has been unchanged for 10 minutes.

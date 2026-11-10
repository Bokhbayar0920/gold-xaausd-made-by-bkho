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

**Keeping it up.** Trading works only while the PC is on and awake, MT5 is logged in, and both windows are open. When they aren't, the site keeps working as a signal dashboard and the Trade button says the bridge can't be reached. To trade with the PC off, run it on a VPS (next section). MetaQuotes' built-in "MQL5 VPS" can't run Python, so it won't work.

## Run it on a VPS (24/7, PC off)

The same bridge, unchanged, on a Windows server in the cloud. The ngrok tunnel moves with it, so **`MT5_BRIDGE_URL` in Vercel stays the same** and the website needs no change. No inbound port is opened: the tunnel connects *out* from the VPS.

**Cost first (checked November 2026).** AWS no longer gives new accounts 750 free hours a month. Accounts opened since 15 July 2025 get $100 in credits, up to $100 more for trying services, and a 6-month "Free plan". When the plan ends or the credits run out, a Free-plan account closes unless you upgrade it to a paid plan. A Windows instance costs more than Linux (the licence is in the hourly price). Use **t3.small** (2 GB RAM): Windows plus MT5 crawl on t3.micro's 1 GB. Expect roughly **$30 a month** on demand (check the EC2 pricing page for your region), so the credits cover a few months. Many brokers offer a free VPS to active clients, which may be cheaper over time. The steps are the same on any Windows VPS.

### 1. Launch the instance

1. Sign up at [aws.amazon.com/free](https://aws.amazon.com/free/), then open **EC2** in a region near your broker's server (latency matters for fills).
2. **Launch instance**:
   - **Name:** `gold-desk-mt5`.
   - **AMI:** *Microsoft Windows Server 2022 Base*.
   - **Instance type:** `t3.small`.
   - **Key pair:** create one (RSA, `.pem`) and keep the file. You need it to read the Administrator password.
   - **Network settings → Security group:** allow **RDP (3389) from "My IP" only**. Add **no other rule**: the bridge needs no inbound port.
   - **Storage:** 30 GB gp3.
   - Then **Launch**.
3. When it's running: **Connect → RDP client → Get password** (upload the `.pem`), **Download remote desktop file**, open it and log in as `Administrator`. Change the password right away.

### 2. Install MT5 and Python

1. In the VPS's browser, download **MetaTrader 5 from your broker's website** (their build has their servers listed). Install it, log in to your **demo** account, then turn on algorithmic trading in two places:
   - **Tools → Options → Expert Advisors → Allow algorithmic trading**.
   - The **Algo Trading** button in the toolbar.
2. Install **Python 3.12, 64-bit** from [python.org](https://www.python.org/downloads/windows/). Tick **Add python.exe to PATH**.
3. Copy the `python_bridge` folder onto the VPS (e.g. `C:\GoldDesk\python_bridge`). `git clone` works too: install Git first, or copy the folder over RDP.
4. In PowerShell:
   ```powershell
   cd C:\GoldDesk
   pip install -r python_bridge\requirements.txt
   copy python_bridge\.env.example python_bridge\.env
   notepad python_bridge\.env
   ```
   Set `BRIDGE_TOKEN` to the same value as `MT5_BRIDGE_TOKEN` in Vercel, `NGROK_URL` to your ngrok static address, and leave `ALLOW_REAL_ACCOUNT=false` until you've tested on demo.

### 3. Move the tunnel

1. **Stop the bridge and ngrok on your home PC first.** On the free plan, your static domain can be served by only one ngrok agent at a time.
2. On the VPS: `winget install ngrok.ngrok` (or download it from ngrok.com), then `ngrok config add-authtoken <your-ngrok-authtoken>`.
3. Double-click `python_bridge\start-bridge.bat`. It opens the bridge and the tunnel on `NGROK_URL`.

### 4. Check it

- From your phone or PC: `curl https://your-name.ngrok-free.app/api/status` must answer **401**. The tunnel reaches the VPS, and the bridge refuses requests without the token.
- On the dashboard (phone included): **Broker** shows *Connected*, with the account on the VPS. Turn your home PC off and check again.

### 5. Keep it running

- MT5 and the `MetaTrader5` Python package need a logged-in desktop session, not a background service. When you leave, close the RDP window with **X (disconnect)**. Never use *Sign out*, which closes MT5 and the bridge.
- **After a reboot:** Windows Update restarts the server now and then.
  - Sign in automatically with Sysinternals **Autologon**.
  - Press Win+R, type `shell:startup`, and put shortcuts there to `terminal64.exe` and to `start-bridge.bat`.
  - Set Windows Update's active hours to your trading hours.
- Watch it from the phone: the dashboard's Broker status and the trading desk show at once if the bridge or MT5 is down.

### Not recommended: opening port 8000

You *can* expose the bridge directly instead of using a tunnel, but:
- **Vercel has no fixed IP addresses,** so the security group can't be limited to it. The port would be open to the whole internet.
- **The token must then travel over TLS.** The bridge refuses to start with `BRIDGE_HOST=0.0.0.0` unless `BRIDGE_SSL_CERTFILE` and `BRIDGE_SSL_KEYFILE` point to a certificate that browsers trust (a domain name plus e.g. win-acme/Let's Encrypt). Vercel rejects self-signed certificates.
- **You'd add an inbound rule** for TCP 8000 from 0.0.0.0/0, and set `MT5_BRIDGE_URL=https://your-domain:8000`.

The tunnel is simpler, has nothing to renew, and leaves no open port.


## Endpoints

Every request needs the token: `Authorization: Bearer <BRIDGE_TOKEN>` (the older `X-Bridge-Token: <BRIDGE_TOKEN>` header works too; the Next.js app sends both).

| Method | Path | What it does |
|---|---|---|
| GET | `/api/status` | Terminal and account state (`mode`: demo/real), and whether orders can be sent |
| GET | `/api/price?symbol=XAUUSD` | Live bid/ask, the symbol's contract rules, and how long the price has been unchanged |
| POST | `/api/trade` | Validate and send one order. `dry_run: true` runs `order_check` only. Refused while paused |
| GET | `/api/positions` | Open positions and pending orders on `ALLOWED_SYMBOLS`, today's account P&L (since 00:00 UTC), and the pause state |
| GET | `/api/deals?days=90` | Deals and balance operations for the last 1–366 days, for the dashboard's performance figures |
| POST | `/api/close` | Close one position at market. Body: `ticket`, `client_id` (a repeat returns the first result), `dry_run`. Allowed symbols only; works while paused (the pause stops new orders, not exits) |
| POST | `/api/close-all` | Emergency stop: pause trading, cancel pending orders, then close every position at market. Body: `client_id` (a repeat returns the first result), optional `reason`, `dry_run` (checks the closes, sends nothing, doesn't pause) |
| POST | `/api/resume` | Lift the pause |

`POST /api/trade` body: `client_id` (8–40 letters, digits or dashes; a repeat returns the earlier result instead of re-sending), `type` (`buy`, `sell`, `buy_limit`, `sell_limit`), `symbol`, `volume`, `price` (limits only), `sl`, `tp` (both required), `expiration` (limits, UTC seconds), `dry_run`.

## Safety

- **Localhost only, token required.** It listens on 127.0.0.1 (a different `BRIDGE_HOST` is refused without TLS) and has no CORS, so web pages can't call it. Only the Next.js server does: directly in development, or through the tunnel below when the site runs on Vercel. The token must be 32+ characters, because through a tunnel it is the only lock.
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

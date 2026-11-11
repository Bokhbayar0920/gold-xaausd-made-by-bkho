# MT5 data bridge

Real-time gold prices for Gold Desk, straight from your broker's MetaTrader 5: candles (M1 to W1),
bid, ask and spread. The website's charts, setups (entry, stop and target priced with the live
spread) and alerts run on this data. **Data only:** the bridge has no way to place, change or close
orders.

While the bridge can't be reached (PC off, tunnel down), the site keeps working on a backup:
Yahoo Finance's COMEX futures, about 10 minutes delayed, clearly labelled, with setup alerts
paused until the bridge is back.

## What it serves

| Route | Token | Answer |
|---|---|---|
| `GET /api/health` | no | `{"ok": true}`, for uptime checks |
| `GET /api/status` | yes | terminal connected, broker server, symbol, learned UTC offset |
| `GET /api/tick` | yes | `bid`, `ask`, `spread`, `time` (UTC), `quiet_seconds` |
| `GET /api/candles?tf=M1&count=500` | yes | the last bars, oldest first, UTC seconds (the last one is still forming); `tf` is M1, M5, M15, M30, H1, H4, D1 or W1; `count` 1 to 5000 |

The token goes in `Authorization: Bearer <BRIDGE_TOKEN>`.

## Set it up (Windows, next to MetaTrader 5)

The bridge must run on the same machine as the MT5 terminal: the `MetaTrader5` Python package only
talks to a local terminal. A small Windows VPS keeps it up around the clock; your own PC works
while it's on.

1. Install [Python 3.11+](https://www.python.org/downloads/) (tick "Add to PATH"), then in this
   folder's parent:
   ```powershell
   pip install -r mt5_bridge/requirements.txt
   ```
2. Open MetaTrader 5 and log in. Find your broker's gold symbol in Market Watch (e.g. `XAUUSD`).
3. Copy `mt5_bridge/.env.example` to `mt5_bridge/.env` and fill in:
   - `BRIDGE_TOKEN`: a long random secret (`python -c "import secrets; print(secrets.token_urlsafe(32))"`);
   - `MT5_SYMBOL`: the symbol from step 2.
4. A tunnel, so Vercel can reach it without opening a port: create a free
   [ngrok](https://ngrok.com) account, install ngrok, run `ngrok config add-authtoken <your token>`,
   and claim your free static domain (Dashboard → Domains). Put it in `.env` as `NGROK_URL`.
5. Double-click `mt5_bridge/start-bridge.bat`. Two windows open: the bridge and the tunnel.
6. In Vercel → Project → Settings → Environment Variables (Production), set and redeploy:
   - `MT5_BRIDGE_URL`: the `NGROK_URL` address;
   - `MT5_BRIDGE_TOKEN`: the same value as `BRIDGE_TOKEN`;
   - `MT5_SYMBOL`: the same symbol.

## Check it

- `https://<your ngrok address>/api/health` in a browser shows `{"ok":true}`.
- On the dashboard, the ticker says **Live from your broker (MT5)** with Bid, Ask and Spread, and
  the chart says **Real-time broker prices**. If it shows the orange **Backup data** note instead,
  the site can't reach the bridge: check both windows are open and the Vercel variables match.
- Right after the first start, candles wait up to a minute while the bridge learns the broker's
  clock offset from live ticks (it's remembered after that). Over a weekend, set
  `BROKER_UTC_OFFSET_HOURS` instead.

## Notes

- **Requests:** the site reads the price every ~2 s per open dashboard (shared between visitors
  through a 1-second cache) and candles every 5 s to 1 min. ngrok's free plan has monthly request
  limits; on a busy site use a paid tunnel or Cloudflare Tunnel.
- **Times:** MT5 stamps bars in the broker's server time. The bridge converts them to UTC with the
  current offset; bars from before the last daylight-saving switch (weeks back) are an hour off.
- **Rotate the token** if it leaks: new `BRIDGE_TOKEN` in `.env`, same value in Vercel
  (`MT5_BRIDGE_TOKEN`), restart the bridge, redeploy.

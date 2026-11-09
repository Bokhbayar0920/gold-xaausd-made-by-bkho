# Gold Desk price relay

A Cloudflare Worker with one Durable Object (`PriceHub`) that holds the **single** Finnhub WebSocket the free plan allows and broadcasts trades to every visitor. It solves two problems:

- **Devices fighting:** without the relay, each browser opens its own Finnhub connection with the same key, and each new one knocks the previous one offline (phone vs. laptop).
- **Exposed key:** without the relay, the Finnhub key ships in the browser bundle. With it, the key lives only in Cloudflare.

```
Browser ── wss://…/stream ──▶ Worker ──▶ PriceHub (one instance) ──▶ wss://ws.finnhub.io
```

**Behaviour:**
- **On demand:** Finnhub is connected only while someone is watching, and closed about a minute after the last visitor leaves.
- **Instant start:** a new visitor gets the last 30 minutes of prices at once.
- **Recovery:** if Finnhub drops, the relay reconnects with jittered backoff (up to 60 s) and tells visitors its state. The dashboard shows a warning only after 5 s.
- **Heartbeat:** every 30 s, so browsers can spot a dead socket.
- **Origin check:** only sites in `ALLOWED_ORIGINS` can connect.

**Cost:** the Workers **Free** plan covers it. Running Finnhub 24/7 would use about 10,800 of the 13,000 GB-s/day duration allowance. In practice it runs only while the dashboard is open.

## Deploy (one time, about 5 minutes)

1. Create a free Cloudflare account at <https://dash.cloudflare.com/sign-up>.
2. Edit `wrangler.jsonc` → `vars.ALLOWED_ORIGINS`: your site and local dev, comma-separated, e.g.
   `"https://gold-desk.vercel.app,http://localhost:3000"` (add `https://gold-desk-*.vercel.app` for preview deployments).
3. In a terminal, from this folder:
   ```powershell
   cd relay
   npm install
   npx wrangler login                        # opens the browser once
   npx wrangler secret put FINNHUB_API_KEY   # paste the key when asked
   npm run deploy
   ```
   The first deploy asks you to pick a `workers.dev` subdomain. It prints the address, e.g. `https://gold-desk-relay.your-name.workers.dev`.
4. Check it: open `https://gold-desk-relay.your-name.workers.dev/health` → `{"upstream":"idle","clients":0,…}`.
5. In Vercel (and your `.env.local`), set
   `NEXT_PUBLIC_PRICE_RELAY_URL=wss://gold-desk-relay.your-name.workers.dev/stream`,
   then **delete** `NEXT_PUBLIC_FINNHUB_API_KEY` and redeploy. The key leaves the browser bundle.

**Rotate the Finnhub key.** The old key was public in the browser bundle. In the Finnhub dashboard, generate a new one and give it only to the relay (`npx wrangler secret put FINNHUB_API_KEY`). The browser no longer needs it.

## Background alerts (cron)

The Worker also runs every 2 minutes (`triggers.crons` in `wrangler.jsonc`): it asks the hub for recent prices (which opens Finnhub if nobody is watching and keeps it open for 2.5 minutes, so the link stays up between runs) and posts them to the dashboard's `/api/cron/setup-alerts`. Needs the `APP_URL` var and the `CRON_SECRET` secret (the same value as in Vercel); without them the cron logs a warning and does nothing. Full setup: the app's `DEPLOY.md`, "Trade alerts".

Test it locally: `npx wrangler dev --test-scheduled`, then open `http://127.0.0.1:8787/__scheduled` to fire the cron once.

## Day to day

- **Health:** `GET /health` shows the Finnhub link state, connected visitors and the last trade.
- **Logs:** Cloudflare dashboard → Workers → gold-desk-relay → Logs (observability is on).
- **Change origins:** edit `ALLOWED_ORIGINS`, then `npm run deploy`.
- **Local development:** copy `.dev.vars.example` to `.dev.vars` (put a Finnhub key in it), then run `npm run dev`. The relay runs at `ws://127.0.0.1:8787/stream`; set that as `NEXT_PUBLIC_PRICE_RELAY_URL` in the app's `.env.local`. To test without the market open, point `FINNHUB_WS_URL` at a fake server.

## Protocol (relay → browser)

| Frame | When |
|---|---|
| `{ "type": "snapshot", "trades": [[t, p], …] }` | On connect: up to 30 min of prices, at most one per second |
| `{ "type": "trades", "trades": [[t, p], …] }` | New trades, batched every 250 ms (`t` = UNIX ms) |
| `{ "type": "status", "upstream": "connecting" \| "connected" \| "down" \| "error", "message"? }` | Finnhub link changes, and once on connect |
| `{ "type": "hb", "at": 1762… }` | Every 30 s |

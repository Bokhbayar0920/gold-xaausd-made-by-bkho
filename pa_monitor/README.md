# R003 price-action monitor (XAUUSD_HIGH_PROB_PA_FROZEN)

Monitor only: reads prices from the MT5 data bridge, finds ONE frozen price-action setup, sends it to Telegram and keeps a Forward Ledger. It never places an order (`tests/pa-r003.test.mts` scans the code for any trade-request call). **UNTESTED: no edge is claimed**, and no backtest was run (the owner's choice). `log.mts may-trade --subject R003` stays BLOCKED; the only evidence it can ever produce is the Forward Ledger.

- Rules: [FROZEN.json](FROZEN.json) (frozen 2026-12-09, registered as R003 in `evaluation/research-log/`; its sha256 is checked by a test). Any change is a new system and a new variant.
- Detector (pure): `lib/signal/v2/pa/engine.ts`. Feed with reconnect/backoff: `lib/signal/v2/pa/feed.ts`. Ledger: `ledger.ts`. Outage watchdog: `outage.ts`. Texts: `message.ts`.
- Bridge: `mt5_bridge/main.py` serves `/api/stream` (SSE, one cycle per 100 ms: tick + last two bars of all 8 timeframes). Start the bridge as before (`mt5_bridge/README.md`).
- Live view: `/pa` on the website (owner only), through `/api/pa/stream` and `/api/pa/state`. It is a display copy: it publishes nothing.

## Run the monitor (Windows VPS, next to the bridge and MT5)

1. `copy pa_monitor\.env.example pa_monitor\.env` and fill in `MT5_SYMBOL`, `BRIDGE_TOKEN` (the bridge's shared secret), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. `.env` files are git-ignored.
2. Keep `MT5_SYMBOL` the same in `mt5_bridge/.env` (the bridge picks the symbol; the monitor warns on a mismatch).
3. `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs pa_monitor/run.mts` (add `--dry` to log instead of sending Telegram messages).

Needs Node 24 (type stripping). The ledger is `pa_monitor/data/ledger.json` (git-ignored); keep it across restarts: it is what stops a restart from re-sending a signal. If MT5 or the bridge drops for more than 10 s, one Telegram error message goes out (at most one per 5 minutes) and one recovery message when it is back.

## What is not wired, on purpose

Signals and connection notices go only to `TELEGRAM_CHAT_ID` (not through the site's Telegram + FCM dispatch, which needs the Supabase service key and Firebase account on the VPS). They are not broadcast through `lib/server/alert-dispatch.ts` (Telegram + FCM to every Premium user): that would push an UNTESTED hypothesis to subscribers. It is a small change if wanted. The website cannot show the ledger unless the ledger file is on the same machine as the website.

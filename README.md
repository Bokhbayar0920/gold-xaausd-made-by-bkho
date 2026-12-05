# Gold Desk: XAU/USD signal and risk dashboard

Shows only tradable XAU/USD setups, each with an entry, a stop loss and a take profit (scalp and day trade; no multi-day trades), plus the international news that surrounds them.

**Where the setups come from.** Only the books in `pdf books/` (Murphy, Lien; Donnelly, Davey and Douglas inform the news handling, testing and risk rules): flag breakout (Murphy), false-breakout filter and perfect order (Lien), and range bounces at support/resistance (Murphy, Lien). Nothing else: no order blocks, fair value gaps, liquidity sweeps or other concepts that are not in those books.

Next.js 16 (App Router), React 19, Tailwind CSS 4, Lightweight Charts 5, Lucide icons.

```bash
npm install
cp .env.example .env.local   # then add your Finnhub key
npm run dev        # http://localhost:3000
npm run build      # production build
npm run typecheck   # full check; TypeScript 7's incremental cache can report false passes
```

## Deploying

The site deploys to Vercel with no special configuration. See **[DEPLOY.md](DEPLOY.md)** for the step-by-step guide. It analyses and alerts; it doesn't place trades.

## Installable app (PWA)

The site installs to a phone's home screen (Android: browser menu → **Install app**; iPhone Safari: **Share → Add to Home Screen**).

- **Manifest:** `app/manifest.ts` (served at `/manifest.webmanifest`). Icons are in `public/icons/` and `app/apple-icon.png`, plus the favicon `app/icon.svg`. Regenerate them with `npm run icons` (`scripts/generate-icons.mjs`), or replace the files with your own artwork at the same names and sizes.
- **Service worker:** `public/sw.js`, hand-written with no plugin, registered in production only (`components/pwa/ServiceWorkerRegister.tsx`). It caches hashed static files and icons. It never caches pages, `/api/*`, other sites or any non-GET request, so prices and signals are always live. Offline, it shows `public/offline.html`. Bump `VERSION` in `sw.js` to clear old caches.
- **Phones:** the evidence panels start collapsed (`Panel collapsible`), the what-if section shows one side at a time, and the layout respects the iPhone notch and home bar.

## Where things live

| Path | What it does |
|---|---|
| `components/dashboard/Dashboard.tsx` | Main view: chart, Active trades, Pending setups, position calculator, setup track record, news |
| `components/dashboard/NewsPanel.tsx` | International news: dollar index, US 10-year yield, scheduled US releases with countdowns |
| `components/dashboard/TickerBar.tsx` | Live price, 24h change and range, trend, next macro event countdown |
| `components/dashboard/PriceChart.tsx` | Candlestick chart with the entry zone shaded and TP/SL lines, H1/H4; streams trades into the forming candle |
| `components/dashboard/FeedStatusScreen.tsx` | Shown until there's a price: missing key, loading, or no data yet |
| `lib/types.ts` | The data contract a backend must return |
| `app/api/signal/route.ts` | The setups (entry, stop, target) and the market context |
| `lib/signal/engine.ts` | Market context only: price, trend line, news drivers (pure). Trades come from `lib/signal/setups` |
| `lib/signal/indicators.ts` | EMA, RSI, MACD, ATR, swing highs/lows |
| `lib/signal/calendar.ts` | Payrolls and Fed decision dates (2026), New York time to UTC |
| `lib/server/market-data.ts` | Gold loaders for all routes: MT5 first, the Yahoo backup (`withMarketSource`), and the macro series |
| `lib/server/mt5.ts` | Client for the MT5 data bridge: retries, a 15 s cooldown when it's down, short caches |
| `mt5_bridge/main.py` | The MT5 data bridge (Python, next to MetaTrader 5): candles, bid/ask/spread. Data only |
| `app/api/quote/route.ts` | The broker's live bid/ask/spread, polled by the dashboard every ~2 s |
| `lib/signal/redact.ts` | Builds the signed-out preview: removes levels and everything they're built from |
| `lib/supabase.ts` | Browser Supabase client (publishable key) |
| `lib/server/supabase-admin.ts` | Secret-key client and access-token verification (server-only) |
| `components/auth/*` | Auth provider, sign-in dialog, locked overlay, account button |
| `supabase/schema.sql` | Table, constraints, indexes and row level security for the track record |
| `supabase/user-trades.sql` | Saved trades for TP / SL alerts (`user_trades`) |
| `app/api/trades/*`, `lib/server/user-trades.ts` | Save, list and close saved trades; the background TP / SL check |
| `lib/risk.ts` | Lot size constant and the news-window rule |
| `app/api/candles/route.ts` | Gold candles per timeframe: MT5 (real time), or the Yahoo `GC=F` backup |
| `app/api/macro/route.ts` | Dollar index (`DX-Y.NYB`) and US 10-year yield (`^TNX`), cached 5 min |
| `lib/yahoo.ts` | Server-side Yahoo chart client and parsers |
| `lib/market-api.ts` | Response types shared by the API routes and hooks |
| `lib/macro.ts` | Turns live quotes into Fundamental Drivers rows (direction, effect, copy) |
| `lib/finnhub.ts` | Finnhub WebSocket URL and message types |
| `lib/candles.ts` | H4 aggregation, futures-to-spot shift, folding trades into candles, 24h stats |
| `hooks/useLivePrice.ts` | Finnhub WebSocket trade stream with reconnect and coalescing |
| `hooks/useCandles.ts` | Reads `/api/candles` |
| `hooks/useSignal.ts` | Reads `/api/signal` with the spot shift and live price, refreshes every 2 min |
| `hooks/useSpotBasis.ts` | Measures the futures-to-spot gap at matched timestamps |

## Market data

**Live price:** browsers connect to the price relay (`relay/`, a Cloudflare Worker + Durable Object). It holds the single Finnhub WebSocket that the free plan allows, and broadcasts trades to every visitor. A new visitor gets 30 minutes of history at once. Without `NEXT_PUBLIC_PRICE_RELAY_URL`, browsers fall back to connecting to Finnhub directly. `hooks/useLivePrice.ts`:
- Reconnects with jittered backoff.
- Shows the "reconnecting" warning only after 5 s of disconnection.
- Releases the connection in tabs hidden for a minute.

| Data | Source | Where it runs | Key |
|---|---|---|---|
| Live price | The broker's bid/ask from the MT5 data bridge via `/api/quote` (every ~2 s) | Server | `MT5_BRIDGE_URL`, `MT5_BRIDGE_TOKEN` |
| Live price, backup | Finnhub WebSocket, `OANDA:XAU_USD` (spot), only while the bridge is down | Browser | `NEXT_PUBLIC_FINNHUB_API_KEY` |
| Candles M1–W1, live spread | MT5 data bridge via `/api/candles` and the signal | Server | the same |
| Candles, backup | Yahoo Finance `GC=F`, ~10 min delayed, only while the bridge is down | Server | None |
| Dollar index, 10-year yield | Yahoo Finance `DX-Y.NYB`, `^TNX` via `/api/macro` (brokers don't carry them) | Server | None |

**MT5 first, Yahoo as a backup.** Every computation (a signal, a chart request, the alert job, a track-record entry) loads all its gold prices from one source: the broker's MT5 data, or, if any MT5 call fails or the bridge isn't set up, everything from Yahoo (`withMarketSource`). The two are never mixed: Yahoo's futures sit a few dollars above the broker's spot. On MT5 there's no futures-to-spot shift, the bid is the price, and setups are priced with the broker's live spread instead of the assumed $0.30. On the backup the dashboard shows a "Backup data" note and setup alerts pause. The bridge client retries 3 times, then skips the bridge for 15 s so pages don't wait on timeouts. Track-record rows name their source (`price_basis`: `MT5:XAUUSD` or `GC=F`) and are scored only on prices from that source.

No extra npm packages: the routes call the bridge and Yahoo's public chart endpoint with `fetch`.

**Futures vs. spot (the backup).** Yahoo has no spot gold series (`XAUUSD=X` is delisted), so history is COMEX front-month futures. These trade a few dollars above spot, and Yahoo delays them about 10 minutes. On the first live trade the dashboard measures the gap (spot − latest futures quote) and shifts the history by it. The chart notes the shift it applied. The front-month contract rolls near the end of each month, which can leave a small step in the history.

**Yahoo is unofficial.** The chart endpoint is undocumented and rate-limited, and Yahoo's terms limit it to personal use. The routes cache responses (60 s for candles, 5 min for macro) so traffic stays low however many people load the page. Each macro series fails on its own, and the panel says which one is unavailable.

**Finnhub key.** It's `NEXT_PUBLIC_`, so it ships to the browser because Finnhub's WebSocket only accepts the token in the URL. Phase 4 moves the stream behind the server. Finnhub allows one WebSocket connection per key, so several open tabs compete for it.

**Measuring the gap.** Yahoo's futures quote is several minutes old, so "latest spot − latest futures" also captures however far gold moved in that time (after payrolls on 6 Nov 2026 that error was about $29). The dashboard keeps 30 minutes of live trades and compares each futures quote with the spot trade nearest the quote's own timestamp. Until a refreshed quote can be matched (usually within ~10 minutes), it uses the last matched gap saved for the same contract, else a provisional one, and the chart says which.

## Accounts and the track record (Supabase)

**Setup.** Copy the Supabase URL and keys into `.env.local` (see `.env.example`), run `supabase/schema.sql` in the Supabase SQL Editor, set Authentication → URL Configuration → Site URL to your app's address, and restart the dev server.

**What's gated, and where.** Signed-out visitors see the verdict, score and evidence. The exact entry zone, stop, targets, the what-if scenarios and any text quoting a level are removed by the server (`lib/signal/redact.ts`), along with what the levels are built from: the support/resistance swings, moving-average prices, the stop buffer and the hold time. The blur in the UI is presentation only. Signed-in users send their access token, which the server verifies with `getClaims()`. Anonymous sign-ins are refused. Because the engine and its candles are deterministic, a determined person could re-derive levels from public data and this README. The gate stops casual access, not reverse engineering.

**Track record.** The public, unedited log of every Strict Trend setup lives in `public.setup_signals` (`supabase/setup-signals.sql`), recorded by `lib/server/setup-recorder.ts` from the server's own MT5 data (never from request input) and read through `/api/track-record` (Free: delayed and 7 days; Premium: everything). The older score-based "Buy/Sell" record (`/api/history`, `public.signals`) was retired together with that engine; its table can stay or be dropped.

## Admin dashboard (`/admin`)

User management and Premium, for one account only: `bukhuu873@gmail.com` (set in `lib/server/admin-identity.ts`, server-only, so the address never reaches the browser). Setup steps are in `DEPLOY.md` → "Admin account".

- **Who is admin.** `lib/server/admin.ts` decides, re-reading the user from the database with the secret key: exact email (trimmed, case-insensitive), email confirmed, not anonymous, not banned, and the id in `ADMIN_USER_ID` when that's set.
- **Where it's checked.** `proxy.ts` redirects anyone whose session cookie isn't the admin's to `/` before the page loads. `app/admin/layout.tsx` and `page.tsx` run the full database check on every render. Every `/api/admin/*` request runs it again from the Bearer token and also asks Supabase whether the session is still live, so signing out ends access at once. The header link is shown only when `/api/admin/me` says yes; hiding it is cosmetic.
- **Premium.** Grant/Revoke writes `plan` (`"premium"` or `"free"`), `plan_updated_at` and `plan_updated_by` into the user's `app_metadata`, which users can't edit. Each change is logged as an `admin.plan` line in the server log. The user's token picks it up at its next refresh (within an hour). Nothing is gated on the plan yet. When features are, read `app_metadata.plan`, never `user_metadata`.

| Path | What it does |
|---|---|
| `app/admin/*`, `components/admin/AdminDashboard.tsx` | The page: summary, searchable user table (cards on phones), Grant/Revoke with confirmation |
| `app/api/admin/me` | Whether the caller is the admin (drives the header link) |
| `app/api/admin/users` | Registered users, 50 per page |
| `app/api/admin/users/[id]/plan` | `POST { plan }`: grant or revoke Premium |
| `lib/admin-api.ts` | Request and response types shared with the client |

## The owner

The site doesn't place trades: it analyses and alerts. The account in `TRADING_ALLOWED_EMAILS` (the name is from when it could trade) is the site's owner (`lib/server/owner.ts`, checked against the database: confirmed, not banned, and the id in `TRADING_ALLOWED_USER_IDS` when set). The owner gets trade alerts without Premium, and the owner's open dashboard sends each new setup's alert at once (`/api/notifications/dispatch`) instead of waiting for the background job.

## Trade alerts (`hooks/useSetupAlerts.ts`, `lib/server/alert-dispatch.ts`)

Alerts are Premium only (`lib/server/alert-access.ts`):

- Who qualifies: Premium users (`app_metadata.plan`, granted in `/admin`), plus the admin and the trading owner. Banned accounts never qualify.
- Checked against the database, not the access token, every time an alert is sent and every time a user switches alerts on, registers a device or links Telegram. The refusal is `403 PREMIUM_REQUIRED`.
- Free users who open the 🔔 see an upgrade prompt instead of the switches. It links to `NEXT_PUBLIC_UPGRADE_URL` if set, otherwise it says to contact the admin.
- Revoking Premium stops the next send and keeps the user's settings.

For Premium users, the 🔔 next to the chart's timeframe buttons opens a panel with:

- **Alerts:** on or off, saved on the server and off by default. Turning it on asks for notification permission.
- **This device:** Firebase push for this browser or phone.
- **Telegram:** connect or disconnect.

Setup: DEPLOY.md, "Trade alerts".

- **What and when:**
  - Title: "🚨 XAU/USD High-Probability Trade Alert".
  - Body: `[BUY] Entry: … | SL: … | TP: … (R:R …)`.
  - Telegram gets a fuller message in the user's language. A range setup's message also carries its confidence score (`Итгэл 67/100`, `Confidence 67/100`).
  - Sent for each new setup from both engines, Strict Trend and Active / Range (every one running, not only the verdict's), which always has reward at least twice the risk (checked again before sending: under 2:1 never goes out), if it's fresh: within 5 minutes of its trigger bar's close, on every timeframe (`ALERT_WINDOW_MS`). On the real-time MT5 data the job sees a new setup within about 3 minutes (2-minute cron, candles at most a minute old), so each setup gets two chances. Setup alerts pause while the site runs on the delayed backup.
- **Broadcast, once per setup:** `dispatchSetupAlert` does it in three steps.
  1. Claims the setup id in `alert_log`. A second claim from anywhere fails, so it never goes out twice.
  2. Sends to every user with alerts on (`notification_preferences.enabled`) who is still allowed (up to 200 checked one by one, more read 1,000 users at a time): Telegram to each linked chat, then FCM to each of their devices (`fcm_tokens`, through the Firebase Admin SDK in batches of 500).
  3. Cleans up. Chats that blocked the bot are unlinked and dead device tokens are deleted. If nothing at all was delivered, the claim is released so the next run retries.
- **Who calls it:**
  - The price relay's cron (`relay/`, every 2 minutes) posts recent spot prices to `/api/cron/setup-alerts` (secret: `CRON_SECRET`). That runs both setup engines (Strict Trend and Active / Range) for every mode on the broker's real-time MT5 data, priced with the live spread (`computeBackgroundSetups`); the relay's prices are used for the saved trades' TP / SL check.
  - The owner's open dashboard calls `/api/notifications/dispatch` the moment a new setup appears on it, in either strategy. That route is owner only, checks the setup field by field (`lib/alerts.ts`, a range setup's confidence score included) and allows at most 6 calls a minute.
- **Push (`lib/firebase-client.ts`, `public/firebase-messaging-sw.js`):**
  - Turning alerts on registers the device's FCM token (`/api/notifications/devices`). Signing out removes it.
  - Firebase's worker sits under its own scope, next to `public/sw.js`, and shows pushes while the app is closed. Pushes that arrive while the dashboard is open are shown by the page.
  - Every notification is tagged with the setup id, so the page's own notification and the push for the same setup show as one.
- **Telegram linking (`/api/notifications/telegram`, `/api/telegram/webhook`):**
  - **Connect Telegram** opens `t.me/<bot>?start=<code>`. The code is one-time, 32 random characters, valid 15 minutes.
  - **Start** sends `/start <code>` to the webhook, which checks Telegram's secret header and links that chat to the account. A chat belongs to one account at a time.
  - `/status` and `/stop` work in the chat.
  - The panel polls until the link appears.
- **Data:** `supabase/alerts.sql`. Row level security is on with no policies, so only the server, using the service role key, reads or writes these tables.
- **Saved trades (TP / SL alerts):** a Premium user saves a trade from Active trades or the position calculator (`/api/trades`, `supabase/user-trades.sql`). On every cron run, `lib/server/user-trades.ts` compares the relay's recent spot prices with each open trade. The first price at or through its stop or target closes it, with an update that only matches while it's still open, and sends one Telegram message ("Alert: XAU/USD hit your TP at …"). Each send attempt is claimed first, so overlapping runs never alert twice; failures are retried up to 3 times. **Close** marks a trade closed by hand, so it stops being watched.

## Trade decision: the setup engine (`lib/signal/setups`)

The levels on the chart, Active trades, Pending setups and the trade alerts all come from one place: a pattern engine built from the books in `pdf books/` (Murphy, Lien).

| Setup | Source | Trigger (bar close) | Stop | Target |
|---|---|---|---|---|
| Flag / pennant | Murphy ch. 6 | first close above a 3–15 bar flag after a sharp pole (≥ 3 ATR, ≤ 12 bars), flag retracing ≤ ½ the pole | under the flag | pole height projected from the flag's breakout point (Murphy's measuring implication) |
| False-breakout filter | Lien | new 20-bar high, a 2-bar low within 3 bars, a close back above within 3 bars | under the shakeout low | 2 × risk |
| Perfect order | Lien | 10 > 20 > 50 > 100 > 200 SMAs, 5 bars after they first line up | formation bar's low | 2 × risk |
| Range bounce (Active / Range engine, never alerted) | Murphy ch. 4, Lien ch. 8 | rejection candle at a tested support / resistance while ADX < 20 | beyond the bar and the level | just inside the other side of the range |

Shorts are the same rules on the price series turned upside down. Retired: Al Brooks' spike + High 1 and High 2 patterns, and the multi-regime engine (fair value gaps, liquidity sweeps, Asian range, mean reversion, volatility expansion): none of them are in the books. Old signals of the Brooks patterns stay in the public track record.

**Gates of Strict Trend** (flag, false breakout, perfect order; at the trigger bar, `SETUP_RULES` in `lib/signal/setups/engine.ts`): the direction chart (1m→15m, 5m→1H, 15m→1H, 30m→4H, 1H→4H) has ADX(14) above **25** and rising over 3 bars, with the DI on the trade's side and its close on that side of its own 20 EMA; the trading chart's own ADX is above **22**; the trigger close is at most 2 ATR from the trading chart's 20 EMA; reward is at least twice the risk, and the spread (the live broker spread, $0.30 when unknown) is inside the entry and the ratio and at most 15% of the risk. **News gate:** no scalp or day setup triggers from 30 minutes before to 15 minutes after a high-impact US release (CPI, FOMC, payrolls; `lib/signal/calendar.ts`, which lists 2026–2027 only, and CPI only from 10 Nov 2026: before that the gate blocks nothing). **Asian session:** no scalp setup triggers 00:00–07:00 UTC. The mode picks the trading charts: scalp 1m/5m/15m, day 15m/30m/1H. 4H and above only confirm the trend: **there are no multi-day setups**. The forming bar never triggers.

**Gates of the Range engine** (`range-engine.ts`, never alerted) are different: the trading chart's ADX(14) below 20, and the direction chart not in a trend *against* the trade (ADX above 20 and rising; no 20-EMA check). It has **no** news gate, no Asian-session block and no 2 ATR stretch limit.

**Every running setup, straight from the server.** `setups.active` (`lib/signal/setups/active.ts`) lists every setup running now; each shows under Active trades, can be saved for TP/SL alerts, and is alerted when it triggers, also while an older one is still open. A pattern doesn't trigger again on the same side while its own setup is open. Active trades and Pending setups list every trading mode's setups (`setups.allModes`), with All / Scalp / Day trade filters. No setup: *Саармаг (Хүлээх)*.

**Limits.** Real-time only while the MT5 bridge runs: on the Yahoo backup the candles are about 10 minutes late and setups are not generated. Setup rules turn book wording into numbers (pole ≥ 3 ATR, trade-chart ADX 22, direction-chart ADX 25, ...); they're not fitted to past data. There is no validated backtest yet: Phase 01 (`docs/research/phase-01-report.md`) only audited the data and the code and built the offline research environment (`research/`). The public track record (`/api/track-record`) is *not* a live-signal log: `lib/server/setup-recorder.ts` writes every trigger found in the last 150 bars, priced with the spread of the moment of recording, so it can contain setups first discovered after the fact.

## Market context and news (`lib/signal/engine.ts`)

`/api/signal` also returns the market context: the live price, the trend line (price and the 20-day EMA against the 50-day EMA), the daily ATR, the dollar index and US 10-year yield (Yahoo `DX-Y.NYB`, `^TNX`) and the scheduled US releases of the next 7 days. `lib/signal/calendar.ts` lists payrolls, CPI and Fed decisions (federalreserve.gov, bls.gov); extend the list each year. This is context for the setups, not a signal: it has no buy/sell call.

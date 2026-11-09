# Gold Desk: XAU/USD signal and risk dashboard

Answers two questions before you place a gold trade: what's the risk if I buy now, and what happens if I sell now.

Next.js 16 (App Router), React 19, Tailwind CSS 4, Lightweight Charts 5, Lucide icons.

```bash
npm install
cp .env.example .env.local   # then add your Finnhub key
npm run dev        # http://localhost:3000
npm run build      # production build
npm run typecheck   # full check; TypeScript 7's incremental cache can report false passes
```

## Deploying

The site deploys to Vercel with no special configuration. The MT5 bridge stays on your PC and is reached through a tunnel. See **[DEPLOY.md](DEPLOY.md)** for the step-by-step guide.

## Installable app (PWA)

The site installs to a phone's home screen (Android: browser menu → **Install app**; iPhone Safari: **Share → Add to Home Screen**).

- **Manifest:** `app/manifest.ts` (served at `/manifest.webmanifest`). Icons are in `public/icons/` and `app/apple-icon.png`, plus the favicon `app/icon.svg`. Regenerate them with `npm run icons` (`scripts/generate-icons.mjs`), or replace the files with your own artwork at the same names and sizes.
- **Service worker:** `public/sw.js`, hand-written with no plugin, registered in production only (`components/pwa/ServiceWorkerRegister.tsx`). It caches hashed static files and icons. It never caches pages, `/api/*`, other sites or any non-GET request, so prices, signals and trades are always live. Offline, it shows `public/offline.html`. Bump `VERSION` in `sw.js` to clear old caches.
- **Phones:** the evidence panels start collapsed (`Panel collapsible`), the what-if section shows one side at a time, and the layout respects the iPhone notch and home bar.

## Where things live

| Path | What it does |
|---|---|
| `components/dashboard/Dashboard.tsx` | Main view. Holds the live price and position size, re-scores every scenario on each tick |
| `components/dashboard/TickerBar.tsx` | Live price, 24h change and range, trend, next macro event countdown |
| `components/dashboard/VerdictPanel.tsx` | Strong sell to Strong buy call, conviction, trade-plan ladder (TP1, TP2, entry zone, stop) |
| `components/dashboard/ScenarioSection.tsx` | "What if I buy / sell now?" with a lot-size selector |
| `components/dashboard/ScenarioCard.tsx` | Win odds, reward to risk, drawdowns, expected value, risk meter, better-entry comparison |
| `components/dashboard/PositionBar.tsx` | The position drawn to scale: stop, entry, TP1, TP2 |
| `components/dashboard/RiskMeter.tsx` | Low / Medium / High / Extreme meter and badge |
| `components/dashboard/PriceChart.tsx` | Candlestick chart with the entry zone shaded and TP/SL lines, H1/H4; streams trades into the forming candle |
| `components/dashboard/FeedStatusScreen.tsx` | Shown until there's a price: missing key, loading, or no data yet |
| `components/dashboard/TechnicalEvidence.tsx` | RSI, MACD, EMA ribbons, order block, liquidity, ATR |
| `components/dashboard/MacroDrivers.tsx` | DXY, yields, Fed, flows, politics, payrolls |
| `components/dashboard/AnalysisReasoning.tsx` | The model's argument for the call and what would change it |
| `lib/types.ts` | The data contract a backend must return |
| `app/api/signal/route.ts` | The trading signal: verdict, levels, scenario models, evidence, reasoning |
| `lib/signal/engine.ts` | Rules engine: scores inputs, builds levels, assembles the signal (pure, tunable via `SIGNAL_CONFIG`) |
| `lib/signal/indicators.ts` | EMA, RSI, MACD, ATR, swing highs/lows |
| `lib/signal/narrative.ts` | "Why this call" text, written from the engine's numbers |
| `lib/signal/calendar.ts` | Payrolls and Fed decision dates (2026), New York time to UTC |
| `lib/server/market-data.ts` | Shared Yahoo loaders for all routes |
| `app/api/history/route.ts` | Track record: resolves open signals, returns win rate and recent calls |
| `lib/track-record.ts` | Pure outcome scoring (fills, wins, losses, expiry) and stats |
| `lib/server/track-recorder.ts` | Records signals and saves outcomes (secret key, server-only) |
| `lib/signal/redact.ts` | Builds the signed-out preview: removes levels and everything they're built from |
| `lib/supabase.ts` | Browser Supabase client (publishable key) |
| `lib/server/supabase-admin.ts` | Secret-key client and access-token verification (server-only) |
| `components/auth/*` | Auth provider, sign-in dialog, locked overlay, account button |
| `supabase/schema.sql` | Table, constraints, indexes and row level security for the track record |
| `supabase/trading.sql` | `trades` audit table (idempotency), owner-only reads |
| `python_bridge/main.py` | FastAPI bridge to the local MT5 terminal (status, price, trade) |
| `app/api/broker/route.ts` | State of the bridge and terminal (owner only) |
| `app/api/trade/route.ts` | Preview and confirm an order for the active signal |
| `lib/trading/order-plan.ts` | Pure order planning and every safety rule |
| `lib/server/mt5-bridge.ts` | Server-side client for the bridge |
| `lib/server/trading-config.ts` | Allow-list, symbol and size limits |
| `components/trading/*` | Trading provider, MT5 connection dialog, Trade now button and review dialog |
| `lib/risk.ts` | Pure risk engine: reward to risk, expected value, 0–100 risk score |
| `app/api/candles/route.ts` | 7 days of H1 gold candles (Yahoo `GC=F`), cached 60 s |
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
| Live price | Finnhub WebSocket, `OANDA:XAU_USD` (spot) | Browser | `NEXT_PUBLIC_FINNHUB_API_KEY` (free tier works) |
| Chart history, 7 days of H1 | Yahoo Finance `GC=F` via `/api/candles` | Server | None |
| Dollar index, 10-year yield | Yahoo Finance `DX-Y.NYB`, `^TNX` via `/api/macro` | Server | None |

No extra npm packages: the routes call Yahoo's public chart endpoint with `fetch`.

**Futures vs. spot.** Yahoo has no spot gold series (`XAUUSD=X` is delisted), so history is COMEX front-month futures. These trade a few dollars above spot, and Yahoo delays them about 10 minutes. On the first live trade the dashboard measures the gap (spot − latest futures quote) and shifts the history by it. The chart notes the shift it applied. The front-month contract rolls near the end of each month, which can leave a small step in the history.

**Yahoo is unofficial.** The chart endpoint is undocumented and rate-limited, and Yahoo's terms limit it to personal use. The routes cache responses (60 s for candles, 5 min for macro) so traffic stays low however many people load the page. Each macro series fails on its own, and the panel says which one is unavailable.

**Finnhub key.** It's `NEXT_PUBLIC_`, so it ships to the browser because Finnhub's WebSocket only accepts the token in the URL. Phase 4 moves the stream behind the server. Finnhub allows one WebSocket connection per key, so several open tabs compete for it.

**Measuring the gap.** Yahoo's futures quote is several minutes old, so "latest spot − latest futures" also captures however far gold moved in that time (after payrolls on 6 Nov 2026 that error was about $29). The dashboard keeps 30 minutes of live trades and compares each futures quote with the spot trade nearest the quote's own timestamp. Until a refreshed quote can be matched (usually within ~10 minutes), it uses the last matched gap saved for the same contract, else a provisional one, and the chart says which.

## Accounts and the track record (Supabase)

**Setup.** Copy the Supabase URL and keys into `.env.local` (see `.env.example`), run `supabase/schema.sql` in the Supabase SQL Editor, set Authentication → URL Configuration → Site URL to your app's address, and restart the dev server.

**What's gated, and where.** Signed-out visitors see the verdict, score and evidence. The exact entry zone, stop, targets, the what-if scenarios and any text quoting a level are removed by the server (`lib/signal/redact.ts`), along with what the levels are built from: the support/resistance swings, moving-average prices, the stop buffer and the hold time. The blur in the UI is presentation only. Signed-in users send their access token, which the server verifies with `getClaims()`. Anonymous sign-ins are refused. Because the engine and its candles are deterministic, a determined person could re-derive levels from public data and this README. The gate stops casual access, not reverse engineering.

**Track record.** On `/api/signal` requests the server records the current Buy/Sell (never Hold) in futures terms, using only server-side data, so visitors can't influence it. It keeps one open signal per direction, enforced by the database. `/api/history` replays candles to score each one: a limit-order fill at the entry, then target 1 = win and the stop = loss, with ambiguous candles counted as losses. Signals not filled within 48 h, or still running after 5 days, expire and don't count. Win rate = wins / (wins + losses). Everyone sees the stats; signed-in users also see each signal's prices. Recording currently happens when someone has the dashboard open; for an unattended record, call the recorder from a cron job.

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

## MT5 trading (local terminal)

Orders go to the MetaTrader 5 terminal running on this machine, through a small Python bridge (`python_bridge/`, see its README). When the site runs on Vercel, it reaches the bridge through a tunnel (see `python_bridge/README.md`, "Using it from Vercel").

**Setup.**
1. Install the bridge's requirements and copy `python_bridge/.env.example` to `python_bridge/.env`, setting `BRIDGE_TOKEN`.
2. Open MT5, log in, and switch on Algo Trading. Start `python python_bridge/main.py`.
3. In `.env.local`, set `MT5_BRIDGE_TOKEN` (the same value) and `TRADING_ALLOWED_EMAILS` (your sign-in email).
4. Run `supabase/trading.sql` after `schema.sql`, then restart `npm run dev`.

**Who can trade.** The bridge trades the one account logged in on this machine, so signing in isn't enough. Only emails on `TRADING_ALLOWED_EMAILS` see the **Trade now** button or can call `/api/trade`. An empty list means nobody can. The server checks the account in the database on every request: the email must be confirmed and the account not banned, and when `TRADING_ALLOWED_USER_IDS` is set, the user id must be listed too.

**What happens on Trade now.**
1. *Preview:* the server recomputes the signal and reads the live quote and symbol rules from the bridge. It plans one order (`lib/trading/order-plan.ts`):
   - Levels are moved onto MT5's own price. The plan is refused if that price is more than 0.5% from the signal's.
   - A limit order goes at the zone's midpoint and expires after 48 h. A market order is allowed only while price is inside the zone.
   - The stop and target (TP1) must be on the correct sides of the live quote. Size is capped by `MAX_ORDER_LOTS`.

   It then has MT5 check the order (`order_check`: margin, symbol rules) without sending it.
2. *Confirm:* the server repeats all of that and requires the fresh order to match the reviewed one within about $2. It records the attempt under a per-confirmation idempotency key, so a retry can't place a second order (the bridge also ignores repeated ids). Then it sends the order and stores the terminal's answer in `trades`.
3. If the connection drops mid-send, the result is recorded as unknown, and the user is told to check MT5 before retrying.

**Before real money:** the bridge refuses real accounts until `ALLOW_REAL_ACCOUNT=true` in `python_bridge/.env`. Test on demo first.

### Trading desk (owner only)

Shown on the dashboard only to a user who may trade, with the bridge configured. Everyone else sees nothing and sends no requests. All data is live from MT5; nothing is simulated.

| Panel | Data | Notes |
|---|---|---|
| **Live positions** (`LivePositions.tsx`, `hooks/useLivePositions.ts`) | `GET /api/mt5/positions` | Polls every 3 s while positions or orders are open, every 15 s when flat, and not at all while the tab is hidden. Shows XAUUSD positions and pending orders, floating P&L, and today's account P&L against your daily limit |
| **Performance** (`PerformanceMetrics.tsx`) | `GET /api/mt5/performance?days=` | Win rate, max drawdown, profit factor and trade count from the account's XAUUSD deals (`lib/trading/performance.ts`). This is the *account*; the track record panel is the *signal* |
| **Kill switch** (`KillSwitch.tsx`) | `POST /api/mt5/emergency-stop`, `/api/mt5/resume` | "Close all & pause trading", after a confirmation. The bridge pauses first, cancels pending orders, then closes every XAUUSD position. While paused, every order is refused until you press Resume |
| **Max daily drawdown** (in `RiskSettings.tsx`) | sent as `X-Max-Daily-Loss` | Once today's account loss (closed + open, since 00:00 UTC, deposits and credit excluded) reaches it, `/api/trade` refuses new orders. If today's loss can't be measured, it refuses too. The setting is yours to change, so it's a guard against impulse, not a lock: for a hard stop, set `MAX_DAILY_LOSS_PERCENT` on the server, which the setting can't exceed |

**Polling and the tunnel.** On Vercel each poll goes through your tunnel to the bridge. ngrok's free plan has a monthly request allowance, which the kill switch needs too. Polling only runs while the dashboard is visible and backs off when the bridge doesn't answer, so close the tab when you're not watching it.

**If the bridge is unreachable,** the kill switch can't reach MT5 either. Close positions in the MT5 terminal directly.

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
  - Telegram gets a fuller message in the user's language.
  - Sent for each new setup, which always has reward at least twice the risk, if it's fresh: within two of its bars and at least 15 minutes.
- **Broadcast, once per setup:** `dispatchSetupAlert` does it in three steps.
  1. Claims the setup id in `alert_log`. A second claim from anywhere fails, so it never goes out twice.
  2. Sends to every user with alerts on (`notification_preferences.enabled`) who is still allowed (up to 200 checked one by one, more read 1,000 users at a time): Telegram to each linked chat, then FCM to each of their devices (`fcm_tokens`, through the Firebase Admin SDK in batches of 500).
  3. Cleans up. Chats that blocked the bot are unlinked and dead device tokens are deleted. If nothing at all was delivered, the claim is released so the next run retries.
- **Who calls it:**
  - The price relay's cron (`relay/`, every 2 minutes) posts recent spot prices to `/api/cron/setup-alerts` (secret: `CRON_SECRET`). That runs the setup engine for every mode on spot: the futures-to-spot gap is measured like the dashboard does, and no spot means no alert.
  - The owner's open dashboard calls `/api/notifications/dispatch` the moment it locks a setup. That route is owner only, checks the setup field by field (`lib/alerts.ts`) and allows at most 6 calls a minute.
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

## Trade decision: the setup engine (`lib/signal/setups`)

The Buy / Sell / **Саармаг (Хүлээх)** decision, the levels on the chart and what *Trade now* places all come from one place: a pattern engine built from Murphy, Lien, Brooks and Bulkowski. The score, gauge and evidence panels below are context; they don't trigger trades.

| Setup | Source | Trigger (bar close) | Stop | Target |
|---|---|---|---|---|
| Flag / pennant | Murphy ch. 6, Bulkowski ch. 21/34 | first close above a 3–15 bar flag after a sharp pole (≥ 3 ATR, ≤ 12 bars), flag retracing ≤ ½ the pole | under the flag | flag low + pole (Bulkowski's measure rule) |
| False-breakout filter | Lien | new 20-bar high, a 2-bar low within 3 bars, a close back above within 3 bars | under the shakeout low | 2 × risk |
| Perfect order | Lien | 10 > 20 > 50 > 100 > 200 SMAs, 5 bars after they first line up | formation bar's low | 2 × risk |
| Spike + High 1 | Brooks ch. 2, 7 | 3+ strong bars through the 20-bar high, a 1–2 bar pullback above the breakout, close above the pullback | under the pullback | spike measured move |
| High 2 at the 20 EMA | Brooks ch. 17, 25 | two-legged pullback reaching the EMA, bull signal bar, close above it | under the signal bar | leg 1 = leg 2 |

Shorts are the same rules on the price series turned upside down.

**Gates** (at the trigger bar): the direction chart (1m→15m, 5m→1H, 15m→1H, 30m→4H, 1H→4H, 4H→1D, 1D→1W) has ADX(14) above 20 and rising, with the DI on the trade's side; the trading chart's own ADX is above 20; reward is at least twice the risk with a $0.30 spread inside the entry and the ratio. The mode picks the trading charts: scalp 1m/5m/15m, day 15m/30m/1H, swing 4H/1D. The forming bar never triggers.

**One setup, locked.** Of the setups still running (neither stop nor target touched since the trigger), the highest timeframe wins. The dashboard locks its entry, stop and target on the device (`hooks/useLockedSetup.ts`) and shows them unchanged until the live price reaches one of them (checked every 100 ms against the WebSocket price) or the server reports that setup closed. A finished setup is never locked again; only then can the next one appear. No setup: *Саармаг (Хүлээх)*, no levels anywhere, and the gate values per timeframe.

**Trading it.** `/api/trade` takes the setup's id and refuses unless it's the server's active setup. It sends a market order with the setup's stop and target (moved only by the broker-vs-spot gap, at most 0.05%), and only while entering now still gives at least 2:1 (`lib/trading/setup-order.ts`).

**Limits.** The candles are Yahoo's COMEX futures, about 10 minutes delayed and shifted onto spot, so short-timeframe setups are detected late; scalp-mode signals are the weakest for it. The 100 ms refresh is the live price and the stop/target check in the browser; candles and signals still refresh on the server's schedule (1–5 minutes), since Yahoo can't be polled every 100 ms. Setup rules turn book wording into numbers (pole ≥ 3 ATR, ADX 20, ...); they're not fitted to past data and there's no backtest.

## Signal engine (`/api/signal`)

**Trading modes** (`lib/signal/modes.ts`, `?mode=scalp|day|swing`, default `day`). The dashboard's mode switch changes every level; the Buy/Sell verdict is shared. Each mode is a profile of numbers the three agents read, with distances in a volatility unit: the 15-minute ATR for scalps, the daily ATR otherwise. `lib/signal/structure.ts` prepares each mode's candles.

| | Scalp | Day trade | Swing |
|---|---|---|---|
| Technical | M5 order blocks and sweeps; M5 + M15 swings | M30 order blocks and sweeps; H1 swings; today's and yesterday's high/low; Asian, London and New York session highs/lows | H4 order blocks and sweeps (60 days of H1); H4 + D1 swings; 50- and 200-day EMAs |
| Zone width | 0.06–0.24 × 15-min ATR (≈ $0.50–2) | 0.03–0.12 × daily ATR (≈ $2.50–10) | 0.08–0.30 × daily ATR (≈ $7–26) |
| Stop beyond zone | 0.25 × 15-min ATR | 0.2 × daily ATR | 0.5 × daily ATR |
| Target floors | 1.5R / 2.5R | 2R / 3R | 2.5R / 4R |
| Fundamental | releases within 4 h; macro ignored | releases within 24 h; today's DXY and 10Y | releases within 5 days; 20-day DXY and 10Y trend |
| Limit order expiry (MT5) | 2 h | 12 h | 5 days |

**Position sizing** (risk agent, `sizePosition` in `lib/signal/agents/risk.ts`). With an account balance and a risk % on the dashboard (saved in the browser), the Risk section recommends a lot size:
- risk amount = balance × risk % / 100
- risk per lot = stop distance from the zone's midpoint × 100 oz
- lots = risk amount ÷ risk per lot, **rounded down** to 0.01, so it never risks more than the chosen %

Below 0.01 lot it shows 0.01 as the **smallest possible size**, with a High risk flag and the real exposure. The trade dialog never pre-fills that size. It also checks the broker's priced order against the budget, because a market fill away from the zone's middle, or a contract that isn't 100 oz, can lose more at the stop. When the loss is over budget, it offers the size that fits. Recommendations are capped at 100 lots. The balance field accepts `10,000`, `10,000.50` and `2500,5` (a decimal comma), and rejects ambiguous input. While a field is invalid, sizing pauses. Inputs travel as `X-Account-Balance` and `X-Risk-Percent` request headers, never in the URL, so they stay out of request logs. The server validates them: $1–1 billion and 0.01–10%. Signed-out previews never include a size, because with the risk % it would reveal the hidden stop distance. The size follows the mode: tighter scalp stops mean more lots.

If a mode's own candles fail to load, it steps up a timeframe and the card says so. Yahoo's gold futures run a few minutes behind, so scalp levels come from slightly delayed M5 candles (the live price is real time). Session levels assume Yahoo's bar times are UTC. The track record follows day-trade mode only.

**Direction score** (`lib/signal/scoring.ts`). The verdict comes from a point score between −100 and +100:

| Group | Input | Points |
|---|---|---|
| Technical (60) | Daily trend | 15 |
| | Hourly trend | 10 |
| | MACD | 7.5 |
| | RSI | 7.5 |
| | H1 order blocks and liquidity sweeps (demand below price against supply above) | 12 |
| | Price against the 100- and 200-day EMAs | 8 |
| Fundamental (40) | Dollar index | 20 |
| | 10-year yield | 20 |

Inputs without data are left out and the rest is rescaled. The engine returns each input's rescaled points (`direction.inputs`); the UI shows those and doesn't recompute them.

The heaviest release within 48 hours discounts the score by 0.3 × its risk weight (CPI 24%, the Fed 27%). Releases have no direction; they make the evidence less reliable. The discount can demote a Buy or Sell to Hold, but never flips it.

Buy or sell at ±15, strong at ±50. The gauge's percent is the **strength of the lean**, 50 + |points| / 2 (50 = no lean, 100 = every input fully on one side). **It is not a calibrated probability** of price moving that way. Calibrating it needs a track record of resolved trades. The score is mode-independent, so every trading mode gives the same verdict.

The structure input is built to measure structure, not repeat the trend:
- a level swept several times counts once;
- overlapping levels on one side merge into one zone;
- each zone is weighted by nearness and freshness (e-folding 48 h);
- score = tanh((demand − supply) / 2), so one zone moves it by at most ±0.46.

**Entry zone: three agents.** These are deterministic rule modules, not LLMs, so the same data always gives the same levels. The plan is to *wait for* a zone, not to enter at market.
- **Technical** (`lib/signal/agents/technical.ts`): gathers candidate levels on the trade side:
  - daily and hourly swings;
  - unmitigated **order blocks** (the last opposite candle before an impulsive move that broke its range);
  - recent **liquidity sweeps** (a wick through a prior swing that closed back inside);
  - the 50-hour EMA.

  It merges candidates into clusters of at most 0.15 × daily ATR and scores each by confluence, discounted by distance. The best cluster is the zone, chosen from the last closed candle so it doesn't move with every tick.
- **Fundamental** (`agents/fundamental.ts`): judges whether the dollar and the 10-year yield support the direction, and flags US releases due within 72 h (CPI, payrolls, the Fed) as the reason to let price come to the zone. It explains; it doesn't add to the score.
- **Risk** (`agents/risk.ts`): puts the stop beyond the zone by the mode's buffer. Targets are the next opposing levels at or beyond the mode's R:R floors (or exactly at them), rounded away from the entry. It compares that with entering at the current price.

The plan carries all three reports as `analysis`. The dashboard's entry-zone card (`components/dashboard/EntryZoneCard.tsx`) turns them into one combined explanation, in English or Mongolian. Signed-out previews keep the reasoning but lose every price (`lib/signal/redact.ts`).

Deterministic: the same candles, macro data and time always give the same signal. Every weight and threshold is in `SIGNAL_CONFIG` in `lib/signal/engine.ts`.

**Score.** Six inputs, each from −1 (bearish for gold) to +1 (bullish), averaged by weight. Indicators use closed candles only, so levels move when a candle closes, not on every tick.

| Input | Weight | Scoring |
|---|---|---|
| Daily trend | 2 | ±0.5 price vs 50-day EMA, ±0.5 20-day vs 50-day |
| Hourly trend | 1.5 | Same on 20/50-hour EMAs |
| MACD (12, 26, 9), H1 | 1 | ±0.6 histogram sign, ±0.4 rising/falling |
| RSI (14), H4 | 1 | (RSI − 50) / 15, capped; overbought/oversold counts ±0.25 |
| Dollar index | 1.5 | −(daily % change / 0.5%), capped at ±1 |
| US 10-year yield | 1.5 | −(daily bp change / 8 bp), capped at ±1 |

Strong buy ≥ +0.50, Buy ≥ +0.15, Hold inside ±0.15, Sell ≤ −0.15, Strong sell ≤ −0.50. Inputs inside ±0.10 count as neutral in the evidence and text. Missing macro data drops out of the average and the text says the call is technical only.

**Levels** (built for both sides; the plan uses the side the score leans to):
- Entry zone: from the nearest H1 swing low (long) within 1.2× daily ATR, toward price, up to 0.25× ATR wide.
- Stop: 0.3× daily ATR beyond the zone.
- Target 1: first swing high (H1, D1, 7-day high or 50-day EMA) at least 1R from the zone's middle, else 1.5R.
- Target 2: next structure at least 2R away, else 2.5R.

**Odds.** With no drift, the chance of hitting a target `b` away before a stop `a` away is a / (a + b), which makes expected value exactly zero. The signal adds an edge of up to ±10 points (0.10 × score), so any positive expected value comes from the evidence. This adjustment is a rule, not a backtested or calibrated model. "Typical drawdown" is the 75th-percentile dip of winning trades under the same model, and the expected hold time is a·b/σ² hours.

**Event risk.** `lib/signal/calendar.ts` lists 2026 payrolls and Fed decisions (federalreserve.gov, bls.gov). A release adds to risk scores only inside a 48-hour window. Extend the list each year.

`lib/risk.ts` has no UI dependencies, so it can run server-side unchanged.

## Risk score

The score is the sum of four capped factors. The card's "What makes up this score" expander shows the breakdown.

| Factor | Max points |
|---|---|
| Odds of being stopped out (1 − win probability) | 45 |
| Thin payoff (target 1 under 2 : 1) | 25 |
| Stop distance vs. 1.5× daily ATR | 10 |
| Scheduled event before the trade resolves | 20 |

Levels: Low under 30, Medium 30–49, High 50–69, Extreme 70 and up.

Prices, chart history, the dollar index and the 10-year yield are live. The trade plan and analysis are sample content modelled on the gold market of 6 Nov 2026. Nothing here is investment advice.

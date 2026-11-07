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

## MT5 trading (local terminal)

Orders go to the MetaTrader 5 terminal running on this machine, through a small Python bridge (`python_bridge/`, see its README). When the site runs on Vercel, it reaches the bridge through a tunnel (see `python_bridge/README.md`, "Using it from Vercel").

**Setup.**
1. Install the bridge's requirements and copy `python_bridge/.env.example` to `python_bridge/.env`, setting `BRIDGE_TOKEN`.
2. Open MT5, log in, and switch on Algo Trading. Start `python python_bridge/main.py`.
3. In `.env.local`, set `MT5_BRIDGE_TOKEN` (the same value) and `TRADING_ALLOWED_EMAILS` (your sign-in email).
4. Run `supabase/trading.sql` after `schema.sql`, then restart `npm run dev`.

**Who can trade.** The bridge trades the one account logged in on this machine, so signing in isn't enough. Only emails on `TRADING_ALLOWED_EMAILS` see the **Trade now** button or can call `/api/trade`. An empty list means nobody can.

**What happens on Trade now.**
1. *Preview:* the server recomputes the signal and reads the live quote and symbol rules from the bridge. It plans one order (`lib/trading/order-plan.ts`):
   - Levels are moved onto MT5's own price. The plan is refused if that price is more than 0.5% from the signal's.
   - A limit order goes at the zone's midpoint and expires after 48 h. A market order is allowed only while price is inside the zone.
   - The stop and target (TP1) must be on the correct sides of the live quote. Size is capped by `MAX_ORDER_LOTS`.

   It then has MT5 check the order (`order_check`: margin, symbol rules) without sending it.
2. *Confirm:* the server repeats all of that and requires the fresh order to match the reviewed one within about $2. It records the attempt under a per-confirmation idempotency key, so a retry can't place a second order (the bridge also ignores repeated ids). Then it sends the order and stores the terminal's answer in `trades`.
3. If the connection drops mid-send, the result is recorded as unknown, and the user is told to check MT5 before retrying.

**Before real money:** the bridge refuses real accounts until `ALLOW_REAL_ACCOUNT=true` in `python_bridge/.env`. Test on demo first.

## Signal engine (`/api/signal`)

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

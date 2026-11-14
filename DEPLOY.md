# Deploying Gold Desk

Two parts, hosted in two places:

| Part | Where it runs | Why |
|---|---|---|
| Price relay (`relay/`) | **Cloudflare Workers** (free plan) | Holds the one Finnhub connection the free plan allows and broadcasts to every visitor. Vercel functions are short-lived, so they can't. |
| Website and API (`app/`, `lib/`, …) | **Vercel** (free Hobby plan is enough) | Standard Next.js. Vercel detects it; no `vercel.json` needed. |

The site analyses and alerts; it doesn't place trades, so nothing has to run on your own PC.

## Why there's no `vercel.json`

Vercel builds Next.js with zero config: `npm run build` (`next build`), Node 24 (`engines` in `package.json`), API routes as serverless functions. Security headers are set in `next.config.ts`. `.vercelignore` keeps `supabase/` and `relay/` out of the upload. Nothing needs custom routing, rewrites or function settings, so the file would be empty.

## 1. Put the code on GitHub

Create an empty repository at <https://github.com/new>: name it e.g. `gold-desk`, set it to **Private**, and don't add a README or `.gitignore`. Then, in the project folder:

```powershell
git init
git add .
git status                      # check: no .env.local
git commit -m "Gold Desk: initial commit"
git branch -M main
git remote add origin https://github.com/<your-username>/gold-desk.git
git push -u origin main
```

`.gitignore` excludes every `.env*` file except `.env.example`, so your keys stay on your PC.

## 2. Connect it to Vercel

1. Sign in at <https://vercel.com> with your GitHub account.
2. **Add New… → Project**, then **Import** your `gold-desk` repository (if it isn't listed, use "Adjust GitHub App Permissions" to give Vercel access).
3. Leave the build settings as detected: Framework **Next.js**, Root Directory `./`.
4. Open **Environment Variables** on the same screen and add them (next section). Then **Deploy**.

Every later `git push` to `main` redeploys automatically.

## 3. Environment variables in Vercel

On the import screen, or later under **Project → Settings → Environment Variables**. Copy the values from your `.env.local`. `.env.example` explains each one.

**Dashboard (tick Production, Preview and Development):**

| Name | Notes |
|---|---|
| `NEXT_PUBLIC_PRICE_RELAY_URL` | `wss://gold-desk-relay.<you>.workers.dev/stream` (see `relay/README.md`) |
| `NEXT_PUBLIC_FINNHUB_API_KEY` | Only without the relay. Once the relay runs, delete it (the key would otherwise be in the browser code) |
| `NEXT_PUBLIC_SUPABASE_URL` | |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public "anon" key |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret: tick **Sensitive** |
| `ADMIN_USER_ID` | Optional, recommended: your admin account's user id (see step 4) |
| Firebase, Telegram, `CRON_SECRET` | Optional: trade alerts for every user (see "Trade alerts" below) |

**Real-time prices from MT5 (tick Production):** see "MT5 data bridge" below.

| Name | Value |
|---|---|
| `MT5_BRIDGE_URL` | The bridge's address (your ngrok static domain). Must be `https://` (plain `http://` only works for `127.0.0.1` / `localhost`) |
| `MT5_BRIDGE_SECRET` | The bridge's `BRIDGE_TOKEN` (the older name `MT5_BRIDGE_TOKEN` still works). Tick **Sensitive** |
| `MT5_SYMBOL` | Your broker's gold symbol, e.g. `XAUUSD` |

**The owner (tick Production):**

| Name | Value |
|---|---|
| `TRADING_ALLOWED_EMAILS` | Your sign-in email (it must be confirmed). The owner gets alerts without Premium, and their open dashboard sends new setups' alerts at once |
| `TRADING_ALLOWED_USER_IDS` | Optional, recommended: that account's User UID |

You can delete these old trading variables if they're still set: `MAX_ORDER_LOTS`, `MAX_DAILY_LOSS_PERCENT`, `TRADE_PIN`, `MANUAL_PRICE_TOLERANCE`. (Keep, or set again, the three `MT5_*` ones above: the data bridge uses them.)

Changing a variable takes effect on the next deployment: **Deployments → ⋯ → Redeploy**.

### Security checklist (every secret, where it's checked)

Server-only secrets never get a `NEXT_PUBLIC_` prefix (that prefix builds a value into the browser code). Tick **Sensitive** for each in Vercel.

| Variable | What it protects | How it's checked |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`) | Every database read and write (the server applies sign-in, Premium and tier rules) | Only in `lib/server/*` (`import "server-only"`: a client import fails the build) |
| `MT5_BRIDGE_SECRET` | The MT5 data bridge. The server calls the bridge (data flows bridge → server); no route accepts prices pushed from outside | Sent as `Authorization: Bearer …` over https; the bridge compares it in constant time (`hmac.compare_digest`, `mt5_bridge/main.py`) and listens on 127.0.0.1 only |
| `CRON_SECRET` (32+ chars) | `/api/cron/setup-alerts` (the relay's scheduled call) | `Authorization: Bearer …`, `crypto.timingSafeEqual`; 401 otherwise |
| `TELEGRAM_WEBHOOK_SECRET` (24+ chars) | `/api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token`, `crypto.timingSafeEqual`; 401 otherwise. Linking a chat needs a one-time code made by a signed-in Premium account; every send re-checks Premium |
| `TELEGRAM_BOT_TOKEN` | Sending as the bot | Server only |
| `FIREBASE_SERVICE_ACCOUNT` | Sending push notifications | Server only |
| `ADMIN_USER_ID` (recommended) | Pins `/admin` and `/api/admin/*` to one account | `proxy.ts` (cookie session), `app/admin/layout.tsx` and every `/api/admin` route (database check: exact email, confirmed, not banned, this id, live session) |
| `TRADING_ALLOWED_EMAILS` / `TRADING_ALLOWED_USER_IDS` | The owner's alert broadcast (`/api/notifications/dispatch`) | Database check of the account; the broadcast only sends the server's own running setup (never the client's copy) |

Also in place: rate limits per client IP on every `/api` route and `/admin` (`proxy.ts`, `lib/rate-limit.ts`; 429 with `Retry-After`). They're per server instance; for a global limit add a rate-limit rule in **Vercel → Firewall** (e.g. 300 requests/minute per IP on `/api/*`). Sign-in and sign-up go straight to Supabase Auth, which rate-limits them (Authentication → Rate Limits). Security headers (HSTS with preload, `X-Frame-Options: DENY`, `nosniff`, referrer and permissions policies) come from `lib/security-headers.ts`. Every user- or tier-specific API response is `Cache-Control: private, no-store, no-cache, must-revalidate, proxy-revalidate` with `Vary: Authorization, Cookie` (and `CDN-Cache-Control: no-store` for Vercel's edge).

**Database lockdown (once, then after adding any table):** Supabase → SQL Editor → run `supabase/security-hardening.sql`. It turns on row level security for every table in `public`, removes all access for the browser's keys (`anon`, `authenticated`), drops the old "signed-in users may read signals" policy (it let any free account read open levels around the tiers), stops new tables from getting the default browser grants, and then verifies all of it (it fails with the table's name if anything is still open). Plans live in `app_metadata`, which users can't edit; there is no user-editable profile table.

## 4. Tell Supabase about the new address

Supabase → **Authentication → URL Configuration**:

- **Site URL:** `https://<your-project>.vercel.app`
- **Redirect URLs:** add `https://<your-project>.vercel.app/**` and keep `http://localhost:3000/**` for local development.

Without this, the confirmation link in sign-up emails points to the wrong place.

**Admin account.** `/admin` is open only to `bukhuu873@gmail.com`, and only once that address is confirmed:

1. Supabase → **Authentication → Sign In / Providers → Email**: keep **Confirm email** on. With it off, a sign-up counts as confirmed immediately, so whoever registers the address first would be the admin.
2. Supabase → **Authentication → Users**: search for `bukhuu873@gmail.com`. If a user already exists and you didn't create it just now, delete it. (Someone who signed up first with your address keeps their password when you later confirm it.)
3. Sign up on the site with `bukhuu873@gmail.com`, click the confirmation link, then use **Forgot password** to set a new password. That guarantees only you know it.
4. Copy the account's **User UID** (Authentication → Users) into `ADMIN_USER_ID` in Vercel and redeploy. From then on only that exact account is admin, even if the address were ever re-registered.
5. Sign in: **Admin Dashboard** appears in the header.

Do the same check for the owner's email in `TRADING_ALLOWED_EMAILS`, and put that account's User UID in `TRADING_ALLOWED_USER_IDS`.

## 5. Check it

- Open `https://<your-project>.vercel.app`: the price ticks and a verdict appears.
- Sign in with a Premium account: the levels and the risk panel appear (a Free account sees the delayed view).

## Free vs Premium and the public track record

Two plans (`lib/tier/access.ts`). **Free** (signed out, or an account without Premium) sees that a setup fired, its direction, pattern and timeframe alignment; its entry, stop, target and R:R are left out of the server's response until the setup closes or 45 minutes pass, and the per-timeframe breakdown is Premium only. **Premium** (`app_metadata.plan = "premium"`, set in `/admin`; also the admin and the site owner) gets every setup at once, plus Telegram and push alerts.

1. Supabase → **SQL Editor** → paste all of `supabase/setup-signals.sql` → **Run** (safe to re-run). It creates `setup_signals`, the Strict Trend setup log behind the dashboard's "100% Verified & Unedited Track Record". A database trigger makes it append-only: rows can't be deleted, and a recorded setup can only change once, from open to win or loss. Until it exists, `/api/track-record` answers 503 with this instruction.
2. Setups are recorded only from the broker's MT5 data (never on the Yahoo backup), by the server itself, from `TRACK_RECORD_START` (`lib/track/setup-track.ts`) on.
3. Optional, `/pricing`: `NEXT_PUBLIC_PREMIUM_PRICE_MONTHLY` and `NEXT_PUBLIC_PREMIUM_PRICE_ANNUAL` (US dollars; defaults 29 and 290), and `NEXT_PUBLIC_PREMIUM_CHECKOUT_URL_MONTHLY` / `_ANNUAL` (an `https://` checkout link). Without checkout links the Premium button says checkout opens soon. A payment provider's webhook must set the account's `app_metadata.plan` to `"premium"` (`lib/server/tier.ts`, `subscriptionPremium`).
4. Development only: the cookie `gd_preview_tier=free|premium` (the "Dev preview tier" switch in the dashboard footer of `next dev`) previews either plan. Production ignores it.

## Trade alerts (optional)

Alerts are a Premium feature. When a setup triggers, every Premium user who turned on the 🔔 gets it: a push notification on each device they enabled (Firebase Cloud Messaging, also with Gold Desk closed) and a Telegram message if they connected Telegram. Each setup is sent once. You can set up push, Telegram, or both.

How it fits together:

- The price relay's Cloudflare Worker runs a cron every 2 minutes and sends recent spot prices to `/api/cron/setup-alerts`. That runs the setup engine and broadcasts each new setup (`lib/server/alert-dispatch.ts`). Your own open dashboard also broadcasts the moment it sees a setup, so nobody waits for the next cron run. `alert_log` makes sure it goes out once.
- Users' settings, devices and Telegram chats are in Supabase (`notification_preferences`, `fcm_tokens`). Only the server can read them.
- Users connect Telegram themselves: 🔔 → **Connect Telegram** opens the bot with a one-time code. Pressing **Start** sends `/start <code>`, and the webhook (`/api/telegram/webhook`) links that chat to their account.

### 1. Supabase (once)

Supabase → **SQL Editor** → **New query** → paste all of `supabase/alerts.sql` → **Run**. It creates:

- `alert_log`: one row per announced setup.
- `notification_preferences`: per user, alerts on or off, language, Telegram chat.
- `fcm_tokens`: one row per device.

It also removes the old `push_subscriptions` table. Row level security is on with no policies, so browsers can't read these tables. The app reaches them only through the service role key. Running the file again is safe.

Then do the same with `supabase/user-trades.sql`. It creates `user_trades`: the trades users save for TP / SL price alerts (see "Saved trades" below).

### 2. Firebase (push notifications)

1. Go to <https://console.firebase.google.com>, then **Add project**, and name it e.g. `gold-desk`. Google Analytics isn't needed.
2. **Project overview → Add app → Web (`</>`)**. Use the nickname `Gold Desk` and leave Firebase Hosting unticked. Click **Register app**. The `firebaseConfig` it shows gives you five values:

   | firebaseConfig | Vercel variable |
   |---|---|
   | `apiKey` | `NEXT_PUBLIC_FIREBASE_API_KEY` |
   | `authDomain` | `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` |
   | `projectId` | `NEXT_PUBLIC_FIREBASE_PROJECT_ID` |
   | `messagingSenderId` | `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` |
   | `appId` | `NEXT_PUBLIC_FIREBASE_APP_ID` |

   These are public by design. They identify the project but can't send anything. You can find them again later under ⚙ **Project settings → General → Your apps**.
3. ⚙ **Project settings → Cloud Messaging**. Check that **Firebase Cloud Messaging API (V1)** says *Enabled*; if not, use the ⋮ menu to open it in Google Cloud and click **Enable**. Under **Web configuration → Web Push certificates**, click **Generate key pair** and copy the key into `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.
4. ⚙ **Project settings → Service accounts → Generate new private key → Generate key**. A JSON file downloads. This file can send to every device, so keep it secret and don't commit it. Vercel takes it base64-encoded, on one line:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Downloads\gold-desk-firebase-adminsdk-xxxxx.json")) | Set-Clipboard
   ```
   Paste it into `FIREBASE_SERVICE_ACCOUNT` and tick **Sensitive**. Then delete the downloaded file.

### 3. Telegram bot

1. In Telegram, open **@BotFather** and send `/newbot`. Pick a name and a username ending in `bot`. The token it replies with is `TELEGRAM_BOT_TOKEN`, and the username (without `@`) is `TELEGRAM_BOT_USERNAME`.
2. Make a webhook secret (Telegram allows only `A-Z a-z 0-9 _ -`; this one qualifies):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # -> TELEGRAM_WEBHOOK_SECRET
   ```
   Without it the webhook refuses every message (`503 Not configured: TELEGRAM_WEBHOOK_SECRET is missing.`), so the bot can't reply, not even to `/start`.
3. Do the Vercel step below first (and redeploy), then point Telegram at the webhook. Either:
   - **Admin page (easiest):** open `/admin` → **Trade alerts setup** → **Connect the webhook**. It sends the right URL and the secret, and the card shows what Telegram has on file, including its last delivery error. The same card checks every variable below.
   - **By hand:** your address is the production domain under Vercel → Project → Domains (for this repo's default, `https://gold-xaausd-made-by-bkho.vercel.app`). In PowerShell:
     ```powershell
     $token  = "<TELEGRAM_BOT_TOKEN>"
     $secret = "<TELEGRAM_WEBHOOK_SECRET>"
     curl.exe -s "https://api.telegram.org/bot$token/setWebhook" -d "url=https://gold-xaausd-made-by-bkho.vercel.app/api/telegram/webhook" -d "secret_token=$secret" -d 'allowed_updates=["message"]'
     curl.exe -s "https://api.telegram.org/bot$token/getWebhookInfo"
     ```
     The first should answer `{"ok":true,"result":true,"description":"Webhook was set"}`; in the second, `url` is your webhook and `last_error_message` is absent.
4. Connect your account: dashboard → 🔔 → **Connect Telegram** → **Start**. If Start doesn't link (some Telegram apps open the bot without sending the code), send the `/connect <code>` line shown in the panel to the bot instead.

### 4. Vercel

Settings → Environment Variables. Tick at least Production, then **Deployments → ⋯ → Redeploy** (`NEXT_PUBLIC_` values are built into the page, so a redeploy is required).

| Name | Value |
|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `…_AUTH_DOMAIN`, `…_PROJECT_ID`, `…_MESSAGING_SENDER_ID`, `…_APP_ID` | From step 2.2 |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | From step 2.3 |
| `FIREBASE_SERVICE_ACCOUNT` | From step 2.4. Tick **Sensitive** |
| `TELEGRAM_BOT_TOKEN` | From step 3.1. Tick **Sensitive** |
| `TELEGRAM_BOT_USERNAME` | From step 3.1 (optional) |
| `TELEGRAM_WEBHOOK_SECRET` | From step 3.2. Tick **Sensitive** |
| `CRON_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Tick **Sensitive** |
| `APP_URL` | Optional: the address a tapped notification opens, e.g. `https://gold-desk.vercel.app`. Default: your production domain |
| `NEXT_PUBLIC_UPGRADE_URL` | Optional: where free users' **Upgrade to Premium** button leads. Unset: the panel says to contact the admin |

Remove the old `TELEGRAM_CHAT_ID`, `ALERT_LANG`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` if you added them. Each user now chooses their own chat and language.

### 5. The Worker (alerts with every dashboard closed)

If the relay isn't deployed yet, follow `relay/README.md` → "Deploy" first. Then:

1. In `relay/wrangler.jsonc`, set `vars.APP_URL` to your production address, e.g. `"https://gold-desk.vercel.app"` (no slash at the end).
2. Run:
   ```powershell
   cd relay
   npx wrangler secret put CRON_SECRET   # paste the same value as in Vercel
   npm run deploy
   ```
   The output lists `schedule: */2 * * * *`.

### 6. Check it

- **Your settings:** sign in, click 🔔 next to the chart's timeframe buttons, and switch **Alerts** on. Allow notifications. **This device** should then say "Push notifications on". In Supabase → Table Editor, `fcm_tokens` should have a row.
  - On iPhone, add Gold Desk to the Home Screen first (Share → Add to Home Screen) and turn alerts on from that icon. Safari tabs can't receive push.
- **Telegram:** 🔔 → **Connect Telegram** → **Start** in the bot. The bot answers "✅ Telegram is connected…" and the panel shows "Connected as @you" within a few seconds. Send `/status` to the bot to check, or `/stop` to disconnect.
- **Cron:** in `relay/`, run `npx wrangler tail`. Every 2 minutes you see `{"event":"alert-job","status":200,...}`.
  - `status 401`: the two `CRON_SECRET`s differ.
  - `status 503`: `CRON_SECRET` is missing in Vercel.
  - `"skipped":"no spot price"`: the market is closed.
  - `"alerts"` lists each new setup sent this run (`sent`, `duplicate`: already sent, `no-recipients`: nobody has the 🔔 on). An active setup that wasn't sent is under `"skipped"` with the reason, e.g. `"stale: 34 min after its trigger (window 30 min)"`.
- **A sent alert:** Vercel → Logs, search `alert.sent`. Each line shows recipients plus Telegram and push counts (sent, failed, removed).
- **Saved trades:** each cron response has a `levels` part: open trades checked, closed this run, and Telegram alerts sent, skipped, retried or failed. Vercel → Logs, search `trades.levels`.
- **Problems:**
  - "Push isn't set up on the server yet": a `NEXT_PUBLIC_FIREBASE_*` value is missing (redeploy after adding it), or `FIREBASE_SERVICE_ACCOUNT` isn't valid.
  - "Telegram isn't set up on the server yet": `TELEGRAM_BOT_TOKEN` is missing.
  - The bot never answers `/start`: check `/admin` → Trade alerts setup (or `getWebhookInfo`). `503` in the last error: `TELEGRAM_WEBHOOK_SECRET` or the token is missing in Vercel (or not redeployed yet). `401`: the secret Telegram has doesn't match `TELEGRAM_WEBHOOK_SECRET`: press **Connect the webhook** again. No URL: the webhook was never set.

**Who gets alerts.** Users who switched the 🔔 on and are allowed to, checked again at every send (`lib/server/alert-access.ts`):

- Premium users. Grant or revoke Premium in `/admin`.
- The admin account and the trading owner (`TRADING_ALLOWED_EMAILS`), which don't need a plan.

Banned accounts never get alerts. Revoking Premium stops alerts from the next send; their settings are kept and come back if Premium is granted again. Free users who open the 🔔 see "Premium feature" with an upgrade prompt:

- If `NEXT_PUBLIC_UPGRADE_URL` is set (e.g. your pricing or checkout page, then redeploy), the prompt shows an **Upgrade to Premium** button.
- If it isn't set, the prompt says to contact the admin.

There's no payment system yet: Premium is whatever `/admin` grants.

**Saved trades (TP / SL alerts).** In Active trades (**Save for TP/SL alerts** on the signal trade) or the position calculator (**Save as active trade**), a Premium user saves a trade's entry, stop loss and take profit. Every cron run compares the relay's last 30 minutes of spot prices (one a second) with each open trade, from when it was saved. The first price at or through the SL or TP closes the trade and sends one Telegram message: "Alert: XAU/USD hit your TP at 4,100.40". The trade then shows under **Recently closed**. **Close** on a saved trade stops it being watched. It's the same rules as setup alerts: Premium (or the admin / owner), the 🔔 on and Telegram connected; otherwise the trade still closes, without a message. Each alert goes out once, also when two runs overlap. A failed send is retried on the next runs (3 tries within an hour). Prices are only checked while the relay's cron runs (step 5): with the relay down, a level touched in that gap is found on the next run only if it's still in the last 30 minutes.

**Cost.** The free plans cover it:

- **Cloudflare:** the cron runs 720 times a day (Workers Free allows 100,000 requests). It keeps the relay's Finnhub connection open, about 10,800 GB-s of Durable Object time a day (Free allows 13,000).
- **FCM and the Telegram Bot API:** free.
- **Telegram limits:** about 30 messages a second, so the server sends 10 at a time.

## Notes

- **Everyone signs in once more** after this release: sessions moved from browser storage to cookies so the server can check `/admin` before rendering it.

- **Yahoo Finance** may occasionally rate-limit Vercel's servers. Candles and macro data are cached at Vercel's edge (1–5 minutes) to keep requests low. If it happens, the dashboard shows the error and retries.
- **Trading was removed from the site.** The old trading bridge (`python_bridge/`) is gone; if it still runs, stop it. The new `mt5_bridge/` is data only (it can't place orders). The old `trades` table in Supabase is no longer used (drop it if you like: `drop table if exists public.trades;`).
- **MT5 data bridge.** Real-time candles, bid/ask and the live spread come from `mt5_bridge/` on the machine running MetaTrader 5 (your PC, or a Windows VPS to keep it up 24/5), reached through an ngrok tunnel. Setup: `mt5_bridge/README.md`, then the three `MT5_*` variables above and a redeploy. Check: the ticker says **Live from your broker (MT5)** with Bid, Ask and Spread. While the bridge can't be reached the site shows an orange **Backup data** note, runs on Yahoo's delayed futures, and pauses setup alerts (the cron's response says `setup alerts paused`); it switches back by itself within ~15 s of the bridge returning.

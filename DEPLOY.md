# Deploying Gold Desk

Two parts, hosted in two places:

| Part | Where it runs | Why |
|---|---|---|
| Price relay (`relay/`) | **Cloudflare Workers** (free plan) | Holds the one Finnhub connection the free plan allows and broadcasts to every visitor. Vercel functions are short-lived, so they can't. |
| Website and API (`app/`, `lib/`, …) | **Vercel** (free Hobby plan is enough) | Standard Next.js. Vercel detects it; no `vercel.json` needed. |
| MT5 bridge (`python_bridge/`) | **Your Windows PC**, next to MetaTrader 5 | The `MetaTrader5` Python package only talks to a terminal on the same machine. It can't run on Vercel. |

Vercel reaches the bridge through a tunnel (ngrok, free) that gives your PC a fixed `https://` address. If the PC is off, the site still works as a signal dashboard; only the Trade button stops.

## Why there's no `vercel.json`

Vercel builds Next.js with zero config: `npm run build` (`next build`), Node 24 (`engines` in `package.json`), API routes as serverless functions. Security headers are set in `next.config.ts`. `.vercelignore` keeps `python_bridge/` and `supabase/` out of the upload. Nothing needs custom routing, rewrites or function settings, so the file would be empty.

## 1. Put the code on GitHub

Create an empty repository at <https://github.com/new>: name it e.g. `gold-desk`, set it to **Private**, and don't add a README or `.gitignore`. Then, in the project folder:

```powershell
git init
git add .
git status                      # check: no .env.local, no python_bridge/.env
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
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional: Telegram trade alerts (see "Telegram alerts" below). Tick **Sensitive** for the token |

**Trading (tick Production only, so preview deployments can never trade):**

| Name | Value |
|---|---|
| `MT5_BRIDGE_URL` | Your tunnel address, e.g. `https://your-name.ngrok-free.app` (not `127.0.0.1`) |
| `MT5_BRIDGE_TOKEN` | Same as `BRIDGE_TOKEN` in `python_bridge/.env`. Tick **Sensitive** |
| `TRADING_ALLOWED_EMAILS` | Your sign-in email (it must be confirmed) |
| `TRADING_ALLOWED_USER_IDS` | Optional, recommended: that account's User UID |
| `MT5_SYMBOL`, `MAX_ORDER_LOTS` | Optional (defaults `XAUUSD`, `1`) |
| `MAX_DAILY_LOSS_PERCENT` | Optional: a ceiling for the daily loss limit, e.g. `5` |

Changing a variable takes effect on the next deployment: **Deployments → ⋯ → Redeploy**.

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

Do the same check for the email in `TRADING_ALLOWED_EMAILS`, and put that account's User UID in `TRADING_ALLOWED_USER_IDS`.

## 5. Start the bridge and tunnel on your PC

One-time setup and daily use are in `python_bridge/README.md` → "Using it from Vercel". In short: install ngrok, put `NGROK_URL` in `python_bridge/.env`, open MT5, double-click `python_bridge/start-bridge.bat`.

## 6. Check it

- Open `https://<your-project>.vercel.app`: the price ticks and a verdict appears.
- Sign in: the levels and the risk panel appear.
- **Broker** (header) shows "Connected" with your demo account, and the Trade button is available when the verdict is Buy or Sell.
- If Broker says it can't reach the bridge: check the PC is awake, both windows from `start-bridge.bat` are open, and `MT5_BRIDGE_URL` in Vercel matches `NGROK_URL` exactly.

## Telegram alerts (optional)

1. In Telegram, open **@BotFather**, send `/newbot`, pick a name. It replies with the bot token: that's `TELEGRAM_BOT_TOKEN`.
2. Open your new bot and press **Start** (a bot can only message people who started it).
3. Get your chat id: open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser after step 2; the number at `"chat":{"id": ...}` is `TELEGRAM_CHAT_ID`.
4. Add both in Vercel (Production), redeploy, and turn on the 🔔 next to the chart's timeframe buttons.

Only the account owner (the `TRADING_ALLOWED_EMAILS` user) gets Telegram alerts; the bell then says "browser + Telegram".

## Notes

- **Restart the bridge after updating.** The trading desk (positions, performance, kill switch) needs the new endpoints in `python_bridge/main.py`: close the bridge window and run `start-bridge.bat` again. Until then the desk shows an error, and Trade now is refused while a daily loss limit is set, because today's loss can't be checked.

- **Everyone signs in once more** after this release: sessions moved from browser storage to cookies so the server can check `/admin` before rendering it.

- **Yahoo Finance** may occasionally rate-limit Vercel's servers. Candles and macro data are cached at Vercel's edge (1–5 minutes) to keep requests low. If it happens, the dashboard shows the error and retries.
- **Real money:** the bridge refuses real accounts until `ALLOW_REAL_ACCOUNT=true` in `python_bridge/.env`. Keep testing on demo first.
- **Rotate a leaked secret:** generate a new `BRIDGE_TOKEN`, put it in `python_bridge/.env` and in Vercel (`MT5_BRIDGE_TOKEN`), restart the bridge, and redeploy.

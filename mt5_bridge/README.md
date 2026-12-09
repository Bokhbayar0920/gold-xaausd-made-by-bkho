# MT5 data bridge

Data-only bridge to a local Windows MetaTrader 5 terminal. It cannot place, change or close orders. Signal strategy logic lives outside this folder and is unchanged.

Start with the [five-step Windows recovery checklist](RECOVERY.md).

## Endpoints on port 8000

| Route (legacy alias) | Bearer token | Result |
|---|---|---|
| `/health` (`/api/health`) | No | `ok` (process liveness), `mt5Connected`, detected `symbol`, `bid`, `ask`, `spread`, `lastTickAgeMs`, `serverTimestamp` (UTC ISO 8601) |
| `/api/status` | Yes | Connection, broker, symbol, precision and broker UTC offset |
| `/tick?tf=1m` (`/api/tick`) | Yes | Bid, ask, price-unit spread and UTC quote time. Optional `tf` defaults to M1; quotes are shared across timeframes. |
| `/candles?tf=1m&count=500` (`/api/candles`) | Yes | Oldest-first OHLC, UTC seconds, requested `tf`; final bar still forming. Count: 1?5000. |
| `/stream` (`/api/stream`) | Yes | Server-Sent Events for the R003 price-action monitor (data only): `tick` (bid, ask, spread; repeated at least every second), `bars` (`tf` plus the last two bars of that timeframe, sent only when they change; all eight at connect and after an outage) and `down` (MT5/quote unavailable: sent once per outage, repeated every 5 s). One cycle every 100 ms. 100 ms is a refresh interval, not a latency guarantee (the quote snapshot lasts 100 ms, MT5 is read under the same lock as every other route). |

Send `Authorization: Bearer <BRIDGE_TOKEN>` on protected routes. Both route spellings accept `1m, 5m, 15m, 30m, 1h, 4h, 1D, 1W` and legacy `M1, M5, M15, M30, H1, H4, D1, W1`. Invalid timeframe/count returns 422; missing or wrong token returns 401.

Symbol selection prefers `MT5_SYMBOL` (default XAUUSD), then exact XAUUSD, then a deterministic XAUUSD suffix match such as XAUUSDm or XAUUSD.a. If several contracts exist, set the exact broker name. Selection is retained while available and made visible in Market Watch.

Health returns HTTP 200 even when MT5 is unavailable: inspect `mt5Connected`, not just `ok`. Unavailable quotes and unknown symbol are null. Tick age is null until both a quote and broker UTC offset are known; an old cached broker tick keeps its original age. Public health contains quote data but no account details. Data routes return structured 503 errors when disconnected; tick requests also require a valid quote. Candles and status can still answer without a quote if connected and the required metadata/offset is known.

## Polling and time handling

The shared quote snapshot lasts **100 ms**; candles last **one second**, with at most eight cached windows of up to 5000 bars each. Count variations reuse the largest fetched window, and aliases share entries. MT5 calls and cache misses are serialized so simultaneous polls do not duplicate a fetch. Terminal/quote/history errors are cached for one second to limit retries while disconnected or loading; cold MT5 connection attempts have a two-second timeout. Polling every 100 ms is supported locally; candle freshness is still one second. This is a refresh policy, not a measured latency guarantee.

Existing broker-time conversion is retained: learn an offset only from advancing ticks with agreeing observations at least 30 seconds apart, or set a verified `BROKER_UTC_OFFSET_HOURS`. Candles return `OFFSET_UNKNOWN` until known. The current offset applies to all returned bars; history crossing a broker daylight-saving change can be an hour off. No timestamp-provenance claim is added here.

## Cloudflare launcher

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\mt5_bridge\start_bridge.ps1
# Optional explicit executables:
# .\mt5_bridge\start_bridge.ps1 -PythonExe 'C:\Python312\python.exe' -CloudflaredExe 'C:\Tools\cloudflared.exe'
```

Uses this folder's `.venv\Scripts\python.exe` when present, otherwise Python on PATH. Install dependencies into the same interpreter. The launcher checks the MT5 process (and `MT5_PATH` when configured), dependencies and port ownership, starts Python hidden on `127.0.0.1:8000`, waits for `/health`, then starts `cloudflared tunnel --url http://127.0.0.1:8000 --no-autoupdate` hidden. It prints the URL from `.logs/cloudflared.*.err.log`. Keep the PowerShell session open; Ctrl+C stops its own children. If either child exits, both are stopped and the error identifies its log. It never kills existing listeners or launches MT5 manually.

Cloudflare [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) are free temporary development tunnels with no account/domain requirement. The public `trycloudflare.com` URL changes each run. They are not a 24/7 availability guarantee; keep any data client's URL in sync. Obtain the executable from [Cloudflare's Windows downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/). A conflicting local cloudflared configuration may prevent Quick Tunnel startup; inspect its error log.

`start-bridge.bat`, `start_bridge_247.bat` and `watchdog.ps1` are compatibility entry points to this session launcher, with no old automatic restart/scheduled-task setup. `status.ps1` reads local health and recent logs. `run_hidden.vbs` remains a portable hidden shortcut; use the visible PowerShell command for recovery and tunnel URL discovery. No scheduled tasks or machine settings are installed or changed.

## Local validation

Install test-only dependencies into your bridge environment with `python -m pip install -r mt5_bridge/requirements-dev.txt`, then run `python -m unittest discover -s mt5_bridge/tests -v`. Run launcher command-double tests with `powershell -NoProfile -ExecutionPolicy Bypass -File mt5_bridge/tests/test_launcher.ps1`. Tests substitute MT5 and startup commands entirely, use synthetic quotes/bars and require no terminal, history download or tunnel.

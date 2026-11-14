/**
 * Read-only research backtest on real XAUUSD history from the MT5 bridge.
 *
 *   npx tsx scripts/backtest-mt5.ts             use .cache/mt5-history.json if it exists, else fetch once
 *   npx tsx scripts/backtest-mt5.ts --refresh   fetch again from the bridge and overwrite the cache
 *   npx tsx scripts/backtest-mt5.ts --spread 0.35
 *
 * Bridge: MT5_BRIDGE_URL and MT5_BRIDGE_TOKEN from the environment, .env.local or mt5_bridge/.env
 * (BRIDGE_TOKEN there), URL fallback http://127.0.0.1:8765. Only GET /api/candles is called (the
 * bridge's read-only bars route, at most 5000 bars per timeframe, newest back). The cache holds
 * candles only, never the token, and .cache/ is gitignored.
 *
 * Runs lib/signal/strategies/backtest.ts runBacktest on 1m-1D (1W direction only): the 5 Strict Trend
 * patterns, Liquidity Sweep, Fair Value Gap, BOS / CHoCH, Order Block, Asian Range Breakout and London
 * Breakout, each strategy
 * isolated, single-counted, overlaps linked, and prints the per-strategy, per-chart and dedup /
 * overlap tables. Then an A/B for Liquidity Sweep only, computed here and never written back:
 *   A   the current gates (as in liquidity-sweep.ts): direction ADX > 25 and rising with DI and
 *       20 EMA alignment, chart ADX > 22, close within 2 ATR of the 20 EMA, news / Asian blocks
 *   B   sweep-tailored: no direction-chart requirement (its ADX may be flat or pulling back), chart
 *       ADX >= 18 (dead chop below that is still blocked), no 2 ATR cap; news / Asian blocks kept
 *   B+  B plus a directional bias only: the direction chart's last close on the trade's side of its 20 EMA
 * All three use the same detector, the live pricing (R:R >= 2, spread <= 15% of risk, stop = sweep
 * extreme ∓ (spread + 0.1 ATR), target = entry ± (2 × risk + spread)) and the same single-counting.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHART_TIMEFRAMES, TIMEFRAME_SECONDS, type ChartTimeframe } from "../lib/candles";
import type { Candle } from "../lib/types";
import { DIRECTION_TIMEFRAME, SETUP_RULES, triggerTimeBlocked } from "../lib/signal/setups/engine";
import { dmi, ema, mirror } from "../lib/signal/setups/ta";
import type { SetupSide } from "../lib/signal/setups/types";
import { BACKTEST_TIMEFRAMES, linkOverlaps, runBacktest, scoreSignals, singleCount, type StrategyStats } from "../lib/signal/strategies/backtest";
import { closedBars, directionChart, priceSetup, trackOutcome, type DirectionChart } from "../lib/signal/strategies/gates";
import { detectSweep } from "../lib/signal/strategies/liquidity-sweep";
import { STRATEGY_IDS, type StrategySignal } from "../lib/signal/strategies/types";

const ROOT = join(__dirname, "..");
const CACHE = join(ROOT, ".cache", "mt5-history.json");
const MT5_TF: Record<ChartTimeframe, string> = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1H": "H1", "4H": "H4", "1D": "D1", "1W": "W1" };
const MAX_BARS = 5000;

interface HistoryCache {
  fetchedAt: string;
  /** Bridge host only (never the token). */
  bridgeHost: string;
  symbol: string | null;
  serverUtcOffsetHours: number | null;
  bars: Record<ChartTimeframe, Candle[]>;
}

// ---------- configuration ----------
function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

function bridgeConfig(): { url: string; token: string } {
  const local = readEnvFile(join(ROOT, ".env.local"));
  const bridge = readEnvFile(join(ROOT, "mt5_bridge", ".env"));
  const url = (process.env.MT5_BRIDGE_URL || local.MT5_BRIDGE_URL || bridge.MT5_BRIDGE_URL || "http://127.0.0.1:8765").trim().replace(/\/+$/, "");
  const token = (process.env.MT5_BRIDGE_TOKEN || local.MT5_BRIDGE_TOKEN || bridge.MT5_BRIDGE_TOKEN || bridge.BRIDGE_TOKEN || "").trim();
  if (!/^https?:\/\/\S+$/.test(url)) throw new Error("MT5_BRIDGE_URL is not an http(s) URL.");
  if (token.length < 16) throw new Error("No MT5 bridge token found (MT5_BRIDGE_TOKEN in .env.local, or BRIDGE_TOKEN in mt5_bridge/.env).");
  return { url, token };
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Same checks as lib/server/mt5.ts parseBars: finite prices, consistent OHLC, strictly increasing times. */
function parseBars(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) throw new Error("candles missing in the bridge's answer");
  const out: Candle[] = [];
  for (const b of raw as Record<string, unknown>[]) {
    const { time, open, high, low, close } = b ?? {};
    if (![time, open, high, low, close].every(num)) continue;
    const [t, o, h, l, c] = [time, open, high, low, close] as number[];
    if (!(l > 0 && h >= Math.max(o, c) && l <= Math.min(o, c))) continue;
    if (out.length && t <= out[out.length - 1].time) continue;
    out.push({ time: t, open: o, high: h, low: l, close: c });
  }
  return out;
}

async function fetchHistory(): Promise<HistoryCache> {
  const { url, token } = bridgeConfig();
  const host = new URL(url).host;
  console.log(`Fetching XAUUSD history from the MT5 bridge at ${host} (GET /api/candles, up to ${MAX_BARS} bars per timeframe)…`);
  const bars = {} as Record<ChartTimeframe, Candle[]>;
  let symbol: string | null = null;
  let offset: number | null = null;
  for (const tf of CHART_TIMEFRAMES) {
    const res = await fetch(`${url}/api/candles?tf=${MT5_TF[tf]}&count=${MAX_BARS}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "ngrok-skip-browser-warning": "1" },
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await res.json().catch(() => null)) as { symbol?: string; server_utc_offset_hours?: number; candles?: unknown; detail?: { message?: string } } | null;
    if (!res.ok || !body) throw new Error(`bridge ${tf}: ${body?.detail?.message ?? `HTTP ${res.status}`}`);
    bars[tf] = parseBars(body.candles);
    symbol = body.symbol ?? symbol;
    offset = num(body.server_utc_offset_hours) ? body.server_utc_offset_hours : offset;
    console.log(`  ${tf.padEnd(3)} ${String(bars[tf].length).padStart(5)} bars`);
  }
  return { fetchedAt: new Date().toISOString(), bridgeHost: host, symbol, serverUtcOffsetHours: offset, bars };
}

async function loadHistory(refresh: boolean): Promise<HistoryCache> {
  if (!refresh && existsSync(CACHE)) {
    const cached = JSON.parse(readFileSync(CACHE, "utf8")) as HistoryCache;
    console.log(`Using cached history ${CACHE.replace(ROOT, ".")} (fetched ${cached.fetchedAt}; --refresh to fetch again).`);
    return cached;
  }
  const history = await fetchHistory();
  mkdirSync(dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(history));
  console.log(`Saved ${CACHE.replace(ROOT, ".")}.`);
  return history;
}

// ---------- Liquidity Sweep variants (analysis only) ----------
type Variant = "B" | "B+";

/** The direction chart's last close by `closeTime` relative to its 20 EMA (variant B+ bias). */
function emaBias(d: DirectionChart, closeTime: number): "up" | "down" | "none" {
  let j = -1;
  for (let lo = 0, hi = d.bars.length - 1; lo <= hi; ) {
    const mid = (lo + hi) >> 1;
    if (d.bars[mid].time + d.period <= closeTime) {
      j = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (j < 0 || !Number.isFinite(d.ema20[j])) return "none";
  return d.bars[j].close > d.ema20[j] ? "up" : d.bars[j].close < d.ema20[j] ? "down" : "none";
}

const B_MIN_CHART_ADX = 18;

function scanSweepVariant(variant: Variant, tf: ChartTimeframe, bars: Candle[], dirTf: ChartTimeframe, dirBars: Candle[], nowSec: number, spread: number): StrategySignal[] {
  const period = TIMEFRAME_SECONDS[tf];
  const closed = closedBars(bars, period, nowSec);
  const dir = directionChart(dirBars, dirTf);
  const trade = dmi(bars);
  const out: StrategySignal[] = [];
  for (const side of ["long", "short"] as SetupSide[]) {
    const b = side === "long" ? bars : mirror(bars);
    const real = (v: number) => (side === "long" ? v : -v);
    for (let i = 30; i < closed; i++) {
      const closeTime = b[i].time + period;
      if (!(trade.adx[i] >= B_MIN_CHART_ADX)) continue; // dead chop
      if (triggerTimeBlocked(tf, closeTime)) continue; // news window / Asian session
      if (variant === "B+" && emaBias(dir, closeTime) !== (side === "long" ? "up" : "down")) continue;
      const sweep = detectSweep(b, i);
      if (!sweep) continue;
      const priced = priceSetup({ stopAnchor: sweep.stopAnchor, target: null }, b[i].close, trade.atr[i], spread);
      if (!priced) continue;
      const { doneAt, outcome } = trackOutcome(b, i, priced.stop, priced.target);
      out.push({
        id: `${tf}:liquidity-sweep:${side}:${bars[i].time}`,
        strategy: "liquidity-sweep",
        tf,
        directionTf: dirTf,
        side,
        index: i,
        triggeredAt: new Date(closeTime * 1000).toISOString(),
        levels: { entry: real(priced.fill), stopLoss: real(priced.stop), takeProfit: real(priced.target), rewardToRisk: priced.rr },
        outcome,
        doneAt,
        level: { key: `${tf}:${side}:${bars[sweep.pivot].time}`, price: real(sweep.level) },
      });
    }
  }
  return out;
}

// ---------- printing ----------
const LABEL: Record<string, string> = {
  "strict:flag": "Flag",
  "strict:spike-high1": "Spike + High 1",
  "strict:high2-ema": "High 2 at EMA",
  "strict:false-breakout": "False breakout",
  "strict:perfect-order": "Perfect order",
  "liquidity-sweep": "Liquidity Sweep",
  fvg: "Fair Value Gap (FVG)",
  "bos-choch": "BOS / CHoCH",
  "order-block": "Order Block",
  "asian-range-breakout": "Asian Range Breakout",
  "london-breakout": "London Breakout",
};
const pct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const HEAD = `${"".padEnd(22)}${"setups".padStart(7)}${"wins".padStart(6)}${"losses".padStart(7)}${"open".padStart(6)}${"winRate".padStart(9)}${"netR".padStart(9)}${"PF".padStart(7)}${"overlap".padStart(9)}`;
const row = (name: string, s: StrategyStats) =>
  `${name.padEnd(22)}${String(s.totalSetups).padStart(7)}${String(s.wins).padStart(6)}${String(s.losses).padStart(7)}${String(s.open).padStart(6)}${pct(s.winRate).padStart(9)}${s.netR.toFixed(2).padStart(9)}${(s.profitFactor === null ? "-" : s.profitFactor.toFixed(2)).padStart(7)}${String(s.overlapping).padStart(9)}`;
const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
const title = (t: string) => console.log(`\n=== ${t} ${"=".repeat(Math.max(0, 90 - t.length))}`);

async function main() {
  const args = process.argv.slice(2);
  const refresh = args.includes("--refresh");
  const si = args.indexOf("--spread");
  const spread = si >= 0 ? Number(args[si + 1]) : SETUP_RULES.spread;
  if (!(spread > 0 && spread < 5)) throw new Error("--spread must be a dollar amount between 0 and 5.");

  const history = await loadHistory(refresh);
  const bars = history.bars;

  title(`Data: ${history.symbol ?? "XAUUSD"} via ${history.bridgeHost}, fetched ${history.fetchedAt}, spread $${spread}`);
  for (const tf of CHART_TIMEFRAMES) {
    const b = bars[tf] ?? [];
    const role = tf === "1W" ? "direction only" : `trades, direction ${DIRECTION_TIMEFRAME[tf]}`;
    console.log(`${tf.padEnd(4)}${String(b.length).padStart(6)} bars  ${b.length ? `${day(b[0].time)} → ${day(b[b.length - 1].time)} UTC` : "none"}   (${role})`);
  }

  const report = runBacktest({ bars, spread });
  if (report.skipped.length) console.log("Skipped:", report.skipped.map((s) => `${s.tf}: ${s.reason}`).join("; "));

  title("Per-strategy summary (each strategy alone, single-counted)");
  console.log(HEAD);
  for (const id of STRATEGY_IDS) console.log(row(LABEL[id], report.strategies[id]!.stats));
  console.log(row("Combined (events)", report.combined.stats));
  console.log("winRate = wins / (wins + losses); netR: win +R:R, loss −1R; PF = R won / R lost; open setups are excluded.");

  title("Per-timeframe breakdown");
  for (const tf of BACKTEST_TIMEFRAMES) {
    console.log(`\n${tf} (direction ${DIRECTION_TIMEFRAME[tf]})`);
    console.log(HEAD);
    for (const id of STRATEGY_IDS) {
      const s = report.strategies[id]!.byTimeframe[tf];
      if (s) console.log(row(LABEL[id], s));
    }
  }

  title("BOS / CHoCH subtype split (single-counted)");
  const structure = report.composites.flatMap((e) => e.members).filter((s) => s.strategy === "bos-choch");
  console.log(HEAD);
  const merged = new Set(report.composites.filter((e) => e.members.length > 1).flatMap((e) => e.members));
  for (const subtype of ["BOS", "CHoCH"]) console.log(row(subtype, scoreSignals(structure.filter((s) => s.meta?.subtype === subtype), merged)));
  console.log(`${"".padEnd(22)}${BACKTEST_TIMEFRAMES.map((tf) => tf.padStart(9)).join("")}   (setups per chart)`);
  for (const subtype of ["BOS", "CHoCH"]) {
    console.log(`${subtype.padEnd(22)}${BACKTEST_TIMEFRAMES.map((tf) => String(structure.filter((s) => s.meta?.subtype === subtype && s.tf === tf).length).padStart(9)).join("")}`);
  }

  title("Deduplication and overlap audit");
  let droppedTotal = 0;
  for (const id of STRATEGY_IDS) {
    const d = report.strategies[id]!.dropped;
    droppedTotal += d.length;
    const by = d.reduce<Record<string, number>>((m, x) => ((m[x.reason] = (m[x.reason] ?? 0) + 1), m), {});
    console.log(`${LABEL[id].padEnd(22)} dropped ${String(d.length).padStart(4)}  ${Object.keys(by).length ? JSON.stringify(by) : ""}`);
  }
  console.log(`Total duplicates dropped: ${droppedTotal}`);
  const multi = report.composites.filter((e) => e.members.length > 1);
  const combos = multi.reduce<Record<string, number>>((m, e) => {
    const k = e.members.map((s) => LABEL[s.strategy]).join(" + ");
    m[k] = (m[k] ?? 0) + 1;
    return m;
  }, {});
  const signals = Object.values(report.strategies).reduce((n, s) => n + s!.stats.totalSetups, 0);
  console.log(`Counted signals ${signals} → ${report.combined.events} events (${multi.length} cross-strategy overlaps merged, ±1 bar, same chart and side)`);
  for (const [k, n] of Object.entries(combos).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)} × ${k}`);

  title("A/B: Liquidity Sweep gates (analysis only, liquidity-sweep.ts unchanged)");
  // Every other strategy's counted signals, to count each sweep variant's overlaps against.
  const othersKept = report.composites.flatMap((e) => e.members).filter((s) => s.strategy !== "liquidity-sweep");
  const now = Math.max(...CHART_TIMEFRAMES.map((tf) => (bars[tf]?.length ? bars[tf][bars[tf].length - 1].time + TIMEFRAME_SECONDS[tf] : -Infinity)));
  const variants: [string, StrategySignal[]][] = [["A  current gates", report.composites.flatMap((e) => e.members).filter((s) => s.strategy === "liquidity-sweep")]];
  for (const v of ["B", "B+"] as Variant[]) {
    const raw = BACKTEST_TIMEFRAMES.flatMap((tf) => {
      const dirTf = DIRECTION_TIMEFRAME[tf]!;
      return bars[tf]?.length && bars[dirTf]?.length ? scanSweepVariant(v, tf, bars[tf], dirTf, bars[dirTf], now, spread) : [];
    });
    const { kept } = singleCount(raw);
    variants.push([v === "B" ? "B  sweep-tailored" : "B+ B + 20 EMA bias", kept]);
  }
  const overlapCount = (sweeps: StrategySignal[]) => {
    const ev = linkOverlaps([...othersKept, ...sweeps]);
    return new Set(ev.filter((e) => e.members.length > 1 && e.members.some((m) => m.strategy === "liquidity-sweep")).flatMap((e) => e.members.filter((m) => m.strategy === "liquidity-sweep")));
  };
  console.log(HEAD);
  for (const [name, kept] of variants) console.log(row(name, scoreSignals(kept, overlapCount(kept))));
  console.log("\nBy timeframe (setups / winRate / netR):");
  console.log(`${"".padEnd(22)}${BACKTEST_TIMEFRAMES.map((tf) => tf.padStart(18)).join("")}`);
  for (const [name, kept] of variants) {
    const cells = BACKTEST_TIMEFRAMES.map((tf) => {
      const s = scoreSignals(kept.filter((x) => x.tf === tf));
      return (s.totalSetups ? `${s.totalSetups} / ${pct(s.winRate)} / ${s.netR.toFixed(1)}` : "0").padStart(18);
    });
    console.log(`${name.padEnd(22)}${cells.join("")}`);
  }
  console.log(`\nB: chart ADX >= ${B_MIN_CHART_ADX}, news and Asian-session blocks, no direction-chart gate, no 2 ATR cap. B+: B plus the direction chart's close on the trade's side of its 20 EMA.`);
  console.log("All variants: the same detector, R:R >= 2, spread <= 15% of risk, stop = sweep extreme ∓ (spread + 0.1 ATR), target = entry ± (2R + spread), same single-counting.");
}

main().catch((err) => {
  console.error("backtest-mt5:", err instanceof Error ? err.message : err);
  process.exit(1);
});

/**
 * Every user-facing string the dashboard owns, in English and Mongolian.
 *
 * `mn` is typed as `Dict` (the shape of `en`), so a missing or misspelled
 * key fails the type check. Templates are plain functions; numbers arrive
 * already in the shape the UI wants and are formatted here.
 *
 * Long-form engine prose (technical details, macro notes, the "Why this
 * call" sections) is written by the server in English and isn't covered.
 */
import type { SetupPattern } from "../signal/setups/types";
import { fmtLevel, fmtSigned, fmtUsd, fmtUtcTime } from "@/lib/format";
import type { NoTradeKind, ScanTrigger } from "@/lib/signal/live/scanner";
import type { LateStatus } from "@/lib/position-calculator";
import type { PlanStatus } from "@/lib/risk";
import type { TradingMode } from "@/lib/signal/modes";
import type {
  FundamentalAnalysis,
  FundamentalPoint,
  MacroDriver,
  PlanPoint,
  PlanStage,
  Recommendation,
  RiskLevel,
  TrendKind,
  ZoneSource,
} from "@/lib/types";

export type Lang = "en" | "mn";
export const LANGS: Lang[] = ["en", "mn"];

type Bias = "bullish" | "bearish" | "neutral";
type Outcome = "pending" | "active" | "win" | "loss" | "expired";
type Effect = "supports" | "weighs" | "mixed";
type Weight = MacroDriver["weight"];
type FeedKey = "live" | "liveMt5" | "marketClosed" | "waiting" | "connecting" | "reconnecting" | "noKey";
type StatusKey = "watching" | "waiting" | "in-zone" | "past-zone" | "invalidated" | "target-hit";
type Term =
  | "conviction"
  | "timeframe"
  | "stopLoss"
  | "entryZone"
  | "takeProfit"
  | "ema"
  | "macd"
  | "rsi"
  | "atr"
  | "sr"
  | "winProbability"
  | "rewardToRisk"
  | "expectedValue"
  | "maxProfit"
  | "maxLoss"
  | "positionSize"
  | "riskScore"
  | "confluence";

/** Everything the combined "why this zone" explanation is built from. */
export interface ZoneRationaleInput {
  status: PlanStatus;
  long: boolean;
  /** Dollars to the zone while waiting. */
  distance: number | null;
  sources: ZoneSource[];
  fundamental: FundamentalAnalysis;
  rrZone: number;
  rrNow: number | null;
}

const ratio = (n: number) => `${n.toFixed(1)}:1`;
const signed = (n: number, digits: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(digits)}`;
/** Daily levels show the date; intraday ones the date and UTC time. */
const sourceDate = (s: ZoneSource, locale: string) =>
  s.tf === "D1"
    ? new Date((s.time ?? 0) * 1000).toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" })
    : `${shortDate(s.time ?? 0, locale)} UTC (${mnTime((s.time ?? 0) * 1000)} МН)`;
/** "22:52": Ulaanbaatar time (UTC+8, no daylight saving) for a UTC instant in ms. */
const mnTime = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(11, 16);
const shortDate = (unix: number, locale: string) =>
  new Date(unix * 1000).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });
const usd = (n: number) => fmtUsd(Math.abs(n));
const L = (n: number) => fmtLevel(n);

/** Hours as "~40m" / "~22h" / "~1.5 days" style text. */
const holdText = (h: number, u: { m: string; h: string; d: string }) =>
  h < 1
    ? `~${Math.max(5, Math.round((h * 60) / 5) * 5)}${u.m}`
    : h < 36
      ? `~${Math.round(h)}${u.h}`
      : `~${Math.round((h / 24) * 2) / 2}${u.d}`;

const MODE_NAME: Record<Lang, Record<TradingMode, string>> = {
  en: { scalp: "Scalp", day: "Day trade" },
  mn: { scalp: "Скальп", day: "Өдрийн арилжаа" },
};

const en = {
  langName: "English",
  language: "Language",
  /** Calendar event names ("US nonfarm payrolls"). */
  eventName: (name: string) => eventName.en(name),

  account: {
    signIn: "Sign in",
    signOut: "Sign out",
  },

  ticker: {
    broker: (symbol: string) => `${symbol} · MT5`,
    bid: "Bid",
    ask: "Ask",
    spread: "Spread",
    feed: {
      liveMt5: "Live from your broker (MT5)",
      live: "Live from Finnhub (backup feed)",
      marketClosed: "Market closed",
      waiting: "Connected, waiting for trades",
      connecting: "Connecting to Finnhub…",
      reconnecting: "Connection lost, reconnecting…",
      noKey: "No Finnhub API key",
    } satisfies Record<FeedKey, string>,
    feedError: (message?: string) => `Finnhub: ${message ?? "stream error"}`,
    futuresClose: ", showing last GC=F futures close",
    changeUnavailable: "24h change unavailable",
    changeNeedsHistory: "24h change needs chart history",
    over24h: "over 24 hours",
    range24h: "24h range",
    eventIn: (duration: string) => `in ${duration}`,
    released: "released",
    typicalMove: (move: string) => `Typical move ${move}`,
    duration: { d: "d", h: "h", m: "m", s: "s" },
    trend: {
      up: "Uptrend",
      down: "Downtrend",
      recovering: "Recovering",
      "pulling-back": "Pulling back",
      unclear: "Trend unclear",
    } satisfies Record<TrendKind, string>,
    trendSummary: (range: { from: "low" | "high"; pct: number }, ema?: { side: "above" | "below"; level?: number }) =>
      `${range.from === "low" ? `Up ${range.pct.toFixed(1)}% from the 7-day low` : `Down ${range.pct.toFixed(1)}% from the 7-day high`}${
        ema ? `, ${ema.side} the 50-day EMA${ema.level !== undefined ? ` at ${L(ema.level)}` : ""}` : ""
      }`,
  },

  rec: {
    strong_sell: "Strong sell",
    sell: "Sell",
    hold: "Hold",
    buy: "Buy",
    strong_buy: "Strong buy",
  } satisfies Record<Recommendation, string>,

  verdict: {
    title: "Verdict",
    updated: (time: string) => `Updated ${time}`,
    timeframe: (mode: TradingMode, tf: string, holdHours?: number) =>
      `${MODE_NAME.en[mode]} (${tf})${holdHours !== undefined ? `, resolves in ${holdText(holdHours, { m: "m", h: "h", d: " days" })}` : ""}`,
    conviction: "Conviction",
    scaleLabel: "Recommendation scale",
    headline: (stage: PlanStage, rec: Recommendation, long: boolean) => {
      if (stage === "split") return "Stay flat: the evidence is split";
      if (stage === "at-zone") return `${long ? "Buy" : "Sell"}: price is at the entry zone`;
      if (stage === "wait-zone") return long ? "Buy the pullback, not the price" : "Sell the bounce, not the price";
      return {
        strong_buy: "Strong buy: the evidence lines up long",
        buy: "Buy: the evidence leans long",
        hold: "Stay flat: the evidence is split",
        sell: "Sell: the evidence leans short",
        strong_sell: "Strong sell: the evidence lines up short",
      }[rec];
    },
    point: (p: PlanPoint): string => {
      switch (p.kind) {
        case "no-trade-band":
          return `Score ${fmtSigned(p.score)} is inside the ±${p.band.toFixed(2)} no-trade band, so neither side has an edge.`;
        case "inputs-agree":
          return `Score ${fmtSigned(p.score)}: ${p.agree} of ${p.total} live inputs point ${p.direction === "long" ? "up" : "down"}.`;
        case "watch":
          return `Watch for a ${p.direction === "long" ? "buy" : "sell"} from ${L(p.low)}–${L(p.high)}.`;
        case "stop":
          return `Stop loss at ${L(p.price)} is ${usd(p.distance)} away.`;
        case "target":
          return `Target 1 at ${L(p.price)} is ${usd(p.distance)} away (${ratio(p.rr)} reward to risk).`;
        case "to-zone":
          return `Price is ${usd(p.distance)} ${p.direction === "long" ? "above" : "below"} the entry zone.`;
        case "trade-now":
          return `Trading now risks ${usd(p.risk)} to make ${usd(p.reward)} (${ratio(p.rr)}).`;
        case "wait-zone":
          return `Waiting for the zone improves that to ${ratio(p.rr)}.`;
        case "event":
          return p.released
            ? `${eventName.en(p.name)} was just released: expect swings of ${p.move}.`
            : `${eventName.en(p.name)} is due ${eventWhen(p.time)}, inside the trade window, and can move gold ${p.move}.`;
        case "sign-in":
          return p.hold
            ? "Sign in to see the levels being watched on both sides."
            : "Sign in to see the entry zone, stop and targets.";
      }
    },
    status: {
      watching: () => "No trade: watching both sides",
      waiting: (long: boolean): string => (long ? "Waiting for a pullback to the zone" : "Waiting for a bounce to the zone"),
      "in-zone": () => "Price is in the entry zone. Setup is live",
      "past-zone": () => "Past the zone and close to the stop",
      invalidated: () => "Stop hit. This setup is cancelled",
      "target-hit": () => "Target 1 reached without an entry. Setup expired",
    } satisfies Record<StatusKey, (long: boolean) => string>,
    toGo: "to go",
    levelsCaption: "Trade plan levels and their distance from the market price",
    level: "Level",
    price: "Price",
    fromMarket: "From market",
    market: "Market",
    live: "Live",
    takeProfit1: "Take profit 1",
    takeProfit2: "Take profit 2",
    entryZone: "Entry zone",
    stopLoss: "Stop loss",
    recalc: "Levels recalculate as each hourly candle closes.",
    futuresNote: " They're in GC=F futures terms until the first live trade arrives.",
  },

  locked: {
    levels: "Sign in to see the exact Entry, Stop Loss, and TP levels",
    scenarios: "Sign in to see what buying or selling at the live price would risk: stop, targets, odds and drawdown",
    createAccount: "Create free account",
    notConfigured: "Sign-in isn't configured yet. Add the Supabase keys to",
  },

  scenario: {
    title: "What happens if I trade right now?",
    positionSize: "Position size",
    lot: (lots: string) => `${lots} lot`,
    oz: (oz: number) => `${oz} oz`,
    intro: "Both trades start at the live price and update on every tick.",
    perDollar: (lots: string, perMove: string) => `At ${lots} lot, each $1 move in gold is ${perMove} profit or loss.`,
    ifNow: (buy: boolean): string => (buy ? "If you buy now" : "If you sell now"),
    entryAt: (buy: boolean): string => (buy ? "Long at" : "Short at"),
    livePrice: "the live price",
    noPosition: "Price is already past this trade's stop or first target, so there's no position to open here.",
    maxProfit: "Max profit",
    maxProfitNote: (tp2: string, tp1Amount: string) => `At target 2 (${tp2}). ${tp1Amount} at target 1.`,
    maxLoss: "Max loss",
    maxLossNote: (stop: string) => `If the stop at ${stop} is hit.`,
    winProbability: "Win probability",
    winNote: (base: number) => `Target 1 first; ${base}% with no edge`,
    rewardToRisk: "Reward to risk",
    rrNote: (rr2: string) => `${rr2} : 1 to target 2`,
    expectedValue: "Expected value",
    evNote: "Per trade, in units of risk",
    typicalDrawdown: "Typical drawdown",
    typicalNote: "3 in 4 winners dip less than this first",
    noStopLoss: "Loss with no stop",
    noStopNote: (label: string, level: string) => `If price runs to the ${label} (${level})`,
    levelLabel: (label: string) => label,
    scoreBreakdown: "What makes up this score",
    factor: (label: string) => label,
    compareCaption: "Compared with the better entry:",
    compareToggle: "Compare with the better entry",
    sidePicker: "Which trade to show",
    betterEntry: (buy: boolean): string => (buy ? "Buy in the entry zone" : "Sell in the entry zone"),
    at: "at",
    metric: "Metric",
    now: "Now",
    better: "Better entry",
    risk: "Risk",
    bar: { stop: "Stop", entry: "Entry", tp1: "TP1", tp2: "TP2" },
  },

  risk: {
    level: { low: "Low", medium: "Medium", high: "High", extreme: "Extreme" } satisfies Record<RiskLevel, string>,
    badge: (level: string) => `${level} risk`,
    meter: (level: string, score: number) => `${level} risk, ${score} out of 100`,
  },

  bias: { bullish: "Bullish", bearish: "Bearish", neutral: "Neutral" } satisfies Record<Bias, string>,

  technical: {
    title: "Technical evidence",
    count: (n: number) => `${n} indicators`,
    name: {
      d1Trend: "Trend vs 50-day EMA",
      h1Trend: "EMA 20 / 50",
      macd: "MACD (12, 26, 9)",
      rsi: "RSI (14)",
      sr: "Support / resistance",
      atr: "ATR (14)",
    } as Record<string, string>,
  },

  macro: {
    title: "Fundamental drivers",
    liveCount: (live: number, total: number) => `${live} of ${total} live`,
    net: { supports: "Net: supports gold", weighs: "Net: weighs on gold", balanced: "Net: balanced" },
    effect: { supports: "Supports gold", weighs: "Weighs on gold", mixed: "Mixed" } satisfies Record<Effect, string>,
    impact: { high: "High impact", medium: "Medium impact", low: "Low impact" } satisfies Record<Weight, string>,
    sourceLive: "Live, Yahoo Finance",
    sourceCalendar: "Release calendar",
    unavailable: "Unavailable",
    name: { dxy: "US Dollar Index", yields: "US 10-year yield", event: "Scheduled releases" } as Record<string, string>,
  },

  reasoning: {
    title: "Why this call",
    meta: (model: string, used: number, total: number) => `${model}, ${used} of ${total} inputs live`,
    englishNote: null as string | null,
    section: (title: string) => title,
    lockedTitle: "Why these levels",
    lockedBody: "Sign in to see the entry zone, stop and targets, and the structure each one is built on.",
    flipTitle: "What would change this call",
    breakdownTitle: "How the score is built",
    breakdown: (score: string, verdict: string, lean: string, strong: string) =>
      `Score ${score} is a ${verdict}. Buy or sell at ±${lean}, strong at ±${strong}.`,
    breakdownCaption: "Signal inputs, their weight and score from −1 (bearish) to +1 (bullish)",
    component: (label: string) => label,
    macroTag: "macro",
    noData: "No data, left out",
    disclaimer:
      "Generated by a deterministic rules engine from live data: gold from Finnhub (OANDA spot) and Yahoo Finance (COMEX futures, shifted to spot), the dollar index and 10-year yield from Yahoo Finance, and the published release calendar. The odds adjustment is a rule, not a backtested model. Nothing here is investment advice. Leveraged gold trading carries a high risk of loss.",
  },

  track: {
    title: "Track record",
    count: (n: number) => `${n} signals recorded`,
    loading: "Loading the track record…",
    winRate: "Win rate",
    winsLosses: (w: number, l: number) => `${w} wins, ${l} losses`,
    noneResolved: "No signal has resolved yet",
    avg: "Average result",
    avgNote: "Per resolved trade, in units of risk",
    open: "Open",
    openNote: "Waiting for entry or in trade",
    expired: "Expired",
    expiredNote: "Never filled, or ran past 5 days",
    explainer: (basis: string) =>
      `Win rate counts only signals that reached their entry and then hit target 1 (win) or the stop (loss). If a candle touches both, it counts as a loss. Prices are recorded and scored on ${basis}; each signal only against prices from its own source.`,
    basisMt5: (symbol: string) => `your broker's ${symbol} (MT5)`,
    basisFutures: (ticker: string) => `${ticker} futures`,
    caption: "Most recent signals and how they played out",
    recorded: "Recorded (UTC)",
    call: "Call",
    levels: "Entry / stop / TP1",
    outcomeCol: "Outcome",
    result: "Result",
    outcome: {
      pending: "Waiting for entry",
      active: "In trade",
      win: "Hit target 1",
      loss: "Stopped out",
      expired: "Expired",
    } satisfies Record<Outcome, string>,
    signInBefore: "",
    signInAfter: "to see each signal's entry, stop and target prices.",
  },

  chart: {
    title: "Price action and trade levels",
    timeframe: "Timeframe",
    hovered: "Hovered candle",
    current: "Current candle",
    fullscreen: "Expand chart to fullscreen",
    exitFullscreen: "Exit fullscreen",
    fullscreenUnavailable: "Browser fullscreen is unavailable. Showing an expanded chart; press Escape to return.",
    historyUnavailable: "Chart history unavailable. Source details are shown above.",
    empty: "No candles available for this timeframe.",
    loading: (tf: string) => `Loading ${tf} gold candles…`,
    unavailable: (error: string, hasLive: boolean) =>
      `Chart history unavailable: ${error} ${hasLive ? "Showing candles built from live trades since this page opened." : "Candles will build from live trades as they arrive."}`,
    signInLevels: "Sign in to see the entry, stop loss and take profit drawn on the chart.",
    waitNoLevels: "No trade levels while the market is neutral: they're drawn only while a setup is active.",
    sourceMt5: (symbol: string) => `Real-time broker prices: ${symbol} from MetaTrader 5.`,
    source: (name: string, ticker: string, shift: string | null, matched: boolean) =>
      `Backup history: COMEX ${name} futures (${ticker}) from Yahoo Finance, about 10 minutes delayed, ${
        shift === null
          ? "not yet aligned to spot (waiting for the first live trade)."
          : matched
            ? `shifted ${shift} to OANDA spot, measured at matching timestamps. The forming candle is live from Finnhub.`
            : `shifted ${shift} to OANDA spot (provisional: Yahoo's quote is delayed, so this is refined within about 10 minutes).`
      }`,
    legend: {
      entry: "Entry",
      target: "Take profit",
      stop: "Stop loss",
      up: "Up candle (hollow)",
      down: "Down candle (filled)",
      fromCalculator: "Lines from the position calculator",
    },
  },

  feed: {
    loadingTitle: "Loading XAU/USD…",
    loadingBody: "Fetching 7 days of H1 candles and opening the live price stream.",
    calcTitle: "Calculating the signal…",
    calcBody: "Scoring the trend, momentum, dollar and yields, then building entry, stop and target levels.",
    signalErrorTitle: "Couldn't calculate the signal",
    signalErrorRetry: "It retries every 2 minutes. If it keeps failing, Yahoo Finance may be rate limiting the server.",
    noPriceTitle: "No price yet",
    historyFailed: "Chart history didn't load:",
  },

  mode: {
    label: "Trading mode",
    name: MODE_NAME.en,
    blurb: {
      scalp: "Minutes to an hour or two · M5/M15 levels · tight stops",
      day: "Closed within the day · M30/H1, session and daily levels",
    } satisfies Record<TradingMode, string>,
    tip: {
      scalp: "Scalping: very short trades. Levels from 5- and 15-minute candles, small stops, targets from 1.5:1, and only news in the next 4 hours counts.",
      day: "Day trading: in and out the same day. Levels from 30-minute and hourly candles plus session and daily highs/lows, targets from 2:1, news within 24 hours.",
    } satisfies Record<TradingMode, string>,
    explain: "Changes where the zone sits, how far the stop is and which news counts. The Buy/Sell verdict is the same for all three.",
    updating: "Updating levels…",
    degraded: (tf: string) => `Using ${tf} levels: this mode's shorter timeframe isn't available right now.`,
  },

  zone: {
    title: "Target entry zone",
    order: (long: boolean): string => (long ? "Buy limit inside this zone" : "Sell limit inside this zone"),
    watchOrder: (long: boolean): string => (long ? "Zone to watch for a buy" : "Zone to watch for a sell"),
    locked: "Sign in to see the exact zone",
    status: {
      watching: () => "Watching: no trade yet",
      waiting: (d: string) => `Waiting · ${d} away`,
      "in-zone": () => "Price is in the zone",
      "past-zone": () => "Zone broken: don't chase",
      invalidated: () => "Stop hit: setup cancelled",
      "target-hit": () => "Target 1 reached first: expired",
    } as Record<PlanStatus, (distance: string) => string>,
    why: "Why this zone",
    agents: { technical: "Technical", fundamental: "Fundamental", risk: "Risk" },
    confluence: "Confluence",
    source: (s: ZoneSource, long: boolean): string => {
      const when = s.time !== undefined ? ` (${sourceDate(s, "en-US")})` : "";
      const side = long ? "low" : "high";
      const tf = s.tf ? `${s.tf} ` : "";
      switch (s.kind) {
        case "swing":
          return `${tf}swing ${side}${when}`;
        case "order-block":
          return `${tf}${long ? "bullish" : "bearish"} order block${when}`;
        case "liquidity-sweep":
          return `${tf}liquidity sweep${when}`;
        case "ema":
          return s.tf === "D1" ? `${s.period}-day EMA` : `${s.period}-period ${s.tf ?? ""} EMA`;
        case "day-level":
          return `${s.day === "previous" ? "Yesterday's" : "Today's"} ${side}`;
        case "session-level":
          return `${{ asia: "Asian", london: "London", "new-york": "New York" }[s.session ?? "asia"]} session ${side}`;
        case "fallback":
          return "No structure nearby: half the reachable distance from price";
      }
    },
    sourceHint: {
      swing: "A recent turning point where price reversed on this chart timeframe.",
      "order-block": "The last opposite candle before a strong move. Large orders often defend it when price returns.",
      ema: "A moving average that often acts as dynamic support or resistance; the 200-day EMA is the market's long-term line.",
      "day-level": "The day's extreme. Day traders watch these closely, so orders cluster around them.",
      "session-level": "Where the Asian, London or New York session topped or bottomed. Liquidity pools around these.",
      fallback: "No level was close enough, so the zone sits halfway to the farthest reachable distance.",
    },
    stance: { supports: "Macro supports", mixed: "Macro mixed", against: "Macro against: be careful" },
    macroIgnored: "Not used for scalps",
    macroIgnoredNote: "Scalps ignore the day's dollar and yield moves: within a few minutes they barely matter. Only releases in the next 4 hours count.",
    noEvents: (hours: number) => `No scheduled US release in the next ${hours} hours.`,
    fundamental: (p: FundamentalPoint, eventName: (n: string) => string): string => {
      switch (p.kind) {
        case "event-ahead":
          return `${eventName(p.name)} in ${p.hoursAway}h (${shortDate(Date.parse(p.time) / 1000, "en-US")} UTC, ${mnTime(Date.parse(p.time))} МН) can move gold ${p.move}, often straight through nearby levels. Waiting for the zone avoids entering just before that spike.`;
        case "event-released":
          return `${eventName(p.name)} just came out: expect ${p.move} swings while the market digests it.`;
        case "dollar": {
          const span = p.window === "20d" ? "over 20 days" : "today";
          return p.effect === "flat"
            ? `The dollar is roughly flat ${span} (${signed(p.changePct, 2)}%).`
            : `The dollar is ${signed(p.changePct, 2)}% ${span}: a ${p.effect} for this trade.`;
        }
        case "yields": {
          const span = p.window === "20d" ? "over 20 days" : "today";
          return p.effect === "flat"
            ? `The 10-year yield is roughly flat ${span} (${signed(p.changeBp, 1)} bp).`
            : `The 10-year yield is ${signed(p.changeBp, 1)} bp ${span}: a ${p.effect} for this trade.`;
        }
        case "macro-unavailable":
          return "Macro data is unavailable, so this rests on the chart alone.";
      }
    },
    risk: {
      fromZone: (rr1: number, rr2: number) => `From the zone: ${ratio(rr1)} to target 1, ${ratio(rr2)} to target 2.`,
      now: (rr: number | null) => (rr === null ? "Entering at today's price no longer works: price is past the zone." : `Entering at today's price instead: ${ratio(rr)}.`),
      rule: (min: number) => `The stop sits beyond the zone, outside normal noise; targets are the next levels at least ${min}:1 away.`,
    },
    rationale: (z: ZoneRationaleInput, eventName: (n: string) => string): string => {
      const count = z.sources.filter((s) => s.kind !== "fallback").length;
      const levels = count === 0 ? "no strong level is nearby" : count === 1 ? "one level backs it" : `${count} levels line up there`;
      const event = z.fundamental.points.find((p) => p.kind === "event-ahead");
      const eventPart = event && event.kind === "event-ahead" ? ` ${eventName(event.name)} in ${event.hoursAway}h could drive price into it.` : "";
      const macro =
        z.fundamental.stance === "against"
          ? " The dollar and yields work against this trade, so take it only in the zone, with a smaller size."
          : z.fundamental.stance === "supports"
            ? " The dollar and yields support the direction."
            : "";
      switch (z.status) {
        case "watching":
          return `No trade yet: the evidence is split. If ${z.long ? "buyers" : "sellers"} take over, this is the zone to watch: ${levels}.${eventPart}`;
        case "waiting":
          return `Wait for the zone: ${levels}.${eventPart}${macro} Entering there pays ${ratio(z.rrZone)}${z.rrNow !== null ? `, versus ${ratio(z.rrNow)} at today's price` : ""}.`;
        case "in-zone":
          return `Price is inside the zone now: ${levels}.${macro} An entry here pays about ${ratio(z.rrZone)}.`;
        case "past-zone":
        case "invalidated":
          return "Price has broken through the zone, so this setup is off until a new zone forms. Don't chase the move.";
        case "target-hit":
          return "Price reached target 1 without coming back to the zone. The setup expired; wait for the next one.";
      }
    },
  },

  sizing: {
    label: "Position sizing",
    balance: "Account balance ($)",
    risk: "Risk per trade (%)",
    tip: "Position sizing picks the lot size so that, if the stop fills at its price, you lose about your chosen share of the account at most. Gaps and fast news can slip a stop further.",
    hint: (amount: string) => `Risks ${amount} per trade`,
    needBalance: "Enter your balance to get a lot size",
    balanceError: "Enter an amount from $1 to $1,000,000,000, e.g. 10,000 or 2500.50",
    riskError: (min: string, max: string) => `Use ${min}–${max}%`,
    recommended: "Recommended size",
    minimum: "Smallest possible size",
    capped: "Held at the 100-lot cap.",
    lot: (n: string) => `${n} lot`,
    detail: (amount: string, pct: string, balance: string, stop: string) =>
      `Risks ${amount} (${pct}% of ${balance}) if the stop is hit · stop ${stop} from the zone's middle`,
    highRisk: (amount: string, pct: string, limit: string) =>
      `High risk: even the minimum 0.01 lot risks ${amount} (${pct}% of your balance), more than your ${limit}% limit.`,
    noSizing: "Enter your account balance above to get a lot size.",
    signedOut: "Sign in to get a lot size for your account.",
  },

  dataSource: {
    backup:
      "Backup data: the MT5 bridge can't be reached, so charts and signals use Yahoo's COMEX futures, about 10 minutes delayed. Setup alerts are paused until MT5 is back.",
    spread: "Spread",
    tickAge: (ms: number) => (ms < 1000 ? `${ms} ms ago` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s ago`),
    stale: "tick is old",
    delayedNote: "Delayed futures prices, not live spot. No spread, no live setups.",
  },

  liveSetups: {
    title: "Live setups · 8 timeframes",
    matrix: "Timeframe matrix",
    score: "Setup Score",
    scoreHint: "A checklist score (points per condition met), not a win rate.",
    locked: "Locked",
    lockedHint: "Entry, stop and target are fixed from the trigger bar's close and do not move.",
    entry: "Entry",
    stopLoss: "Stop loss",
    takeProfit: "Take profit",
    invalidation: "Invalidation",
    invalidationHint: "A close beyond this level ends the setup.",
    rr: "R:R",
    mtf: "Higher-chart bias",
    aligned: "aligned",
    against: "not aligned",
    adx: "ADX",
    structure: "Structure",
    waiting: "Waiting",
    why: "Why it waits",
    none: "No locked setup on this chart.",
    pick: (tf: string) => `Show ${tf} on the chart`,
    types: { "trend-pullback": "Trend pullback", "compression-breakout": "Compression breakout", "liquidity-sweep": "Liquidity sweep" },
    trend: { up: "up", down: "down", none: "none" },
    freeLevels: "Sign in with Premium to see entry, stop and target.",
    backup: "Live setups need real-time MT5 data.",
    untested: "No demonstrated edge: offline tests were about break-even and roughly 2 in 3 setups hit the stop. A hypothesis, not advice; keep risk per trade small.",
  },
  analysis: {
    title: "Why this decision",
    show: "Analysis",
    showHint: "Draw the measurements the engine used on the chart",
    intro: "Everything drawn is a measurement the engine used. Each step is a rule condition that was met; together they trigger the call. They do not forecast the outcome.",
    steps: {
      bias: "Higher-chart bias",
      trigger: "Trigger",
      trend: "This chart's trend",
      risk: "Stop and target",
      guards: "Guards",
    },
    bias: (htf: string, dir: "BUY" | "SELL", adx: number | null, structure: string) =>
      `${htf} trend is ${dir === "BUY" ? "up" : "down"}: the 20 EMA is ${dir === "BUY" ? "above" : "below"} the 50 EMA and the close is ${dir === "BUY" ? "above" : "below"} the 50 EMA. ADX ${adx === null ? "n/a" : adx.toFixed(0)} is at least 20, so it is trending, not choppy. Swing structure: ${structure}.`,
    structure: { up: "higher highs and higher lows (HH + HL)", down: "lower highs and lower lows (LH + LL)", mixed: "mixed, not against the trade" },
    pullback: (dir: "BUY" | "SELL", pct: number) =>
      `The last ${dir === "BUY" ? "up" : "down"} impulse was pulled back ${pct}% (30-70% allowed) and the pullback tested the 20 EMA. The trigger bar then closed ${dir === "BUY" ? "above" : "below"} the prior bar's ${dir === "BUY" ? "high" : "low"} and the 20 EMA.`,
    box: (dir: "BUY" | "SELL", bars: number, atr: number) =>
      `The last ${bars} bars stayed inside a box ${atr.toFixed(1)} ATR tall (at most 2.5). The trigger bar closed ${dir === "BUY" ? "above" : "below"} the box.`,
    sweep: (dir: "BUY" | "SELL", level: number, extreme: number) =>
      `Stops ${dir === "BUY" ? "under" : "over"} ${level.toFixed(2)} were run to ${extreme.toFixed(2)}, then price closed back ${dir === "BUY" ? "above" : "below"} it: a false breakout in the trend's direction.`,
    trend: (tf: string, agrees: boolean) =>
      agrees ? `The ${tf} chart's own EMAs point the same way. This adds to the Setup Score; it is not required.` : `The ${tf} chart's own EMAs do not point the same way. The call stands on the higher-chart bias and the trigger.`,
    risk: (buffer: number, risk: number, atrX: number, rr: number) =>
      `The stop sits ${buffer.toFixed(2)} beyond the structure (spread plus a buffer). Risk is ${risk.toFixed(2)}, ${atrX.toFixed(1)} ATR (allowed 0.5-4). The target gives ${rr.toFixed(2)}R (at least 2R is required).`,
    guards: "No high-impact news window, spread within 20% of the risk and 0.5 ATR, and (on 15m and below) not the quiet Asian session. Failing any of these makes the engine wait.",
    notUsed: "Not inputs of this engine, so not drawn as reasons: RSI, MACD, Fibonacci, volume, order flow, sentiment, other markets.",
    marks: { trigger: "Trigger", impulse: "Impulse" },
    legend: {
      ema20: "20 EMA",
      ema50: "50 EMA",
      adx: (htf: string) => `${htf} ADX (gate: 20)`,
      leg: "Impulse and pullback",
      box: "Compression box",
      swept: "Swept level",
    },
  },
  scan: {
    title: "Scan Trade Setup",
    sub: "Арилжаа шинжлэх",
    intro: "Runs the live rules over all 8 charts once and picks the single best opportunity. Display only: never an order.",
    button: "Scan now",
    rescan: "Scan again",
    scanning: "Scanning 8 charts…",
    status: { ENTER_NOW: "ENTER NOW", UPCOMING_SETUP: "UPCOMING", NO_TRADE: "NO TRADE" } as Record<"ENTER_NOW" | "UPCOMING_SETUP" | "NO_TRADE", string>,
    statusHint: {
      ENTER_NOW: "A locked setup triggered on a closed bar; its levels no longer move.",
      UPCOMING_SETUP: "No trigger yet. The plan below applies only if the exact candle close happens.",
      NO_TRADE: "Nothing qualifies under the rules. Staying flat is the trade.",
    } as Record<"ENTER_NOW" | "UPCOMING_SETUP" | "NO_TRADE", string>,
    timeframe: "Timeframe",
    direction: "Direction",
    rule: "Book setup",
    whenTitle: "When to enter?",
    when: (w: ScanTrigger) => {
      const at = fmtUtcTime(w.closeBy);
      const p = L(w.price);
      if (w.kind === "triggered") return `Triggered on the ${w.tf} close at ${at}. Enter near ${p}: stop and target are locked and do not move.`;
      if (w.kind === "sweep-reclaim")
        return `Wait for price to trade ${w.side === "above" ? "below" : "above"} ${p}, then a ${w.tf} candle to close back ${w.side} ${p} (first chance: the ${at} close).`;
      return `Only after a ${w.tf} candle closes ${w.side} ${p} (first chance: the ${at} close). No close ${w.side} ${p}, no trade.`;
    },
    trigger: "Trigger close",
    zone: "Setup zone",
    projected: "Projected levels: they lock only when the trigger candle closes, and may differ slightly.",
    copy: (label: string) => `Copy ${label}`,
    copied: "Copied",
    copyAll: "Copy for MT5",
    copyFailed: "Couldn't copy: select the number instead.",
    reasoning: "Why",
    noTrade: {
      chop: "Sideways / choppy: the higher charts are not trending (ADX < 20 or the 20/50 EMAs are mixed).",
      spread: "The spread is too wide for the risk: liquidity is thin.",
      news: "Inside a high-impact news window.",
      session: "Quiet Asian session: the short charts stay flat.",
      data: "Live MT5 broker data is unavailable: the delayed futures backup is never scanned for trades.",
      "no-zone": "There is a trend, but price is in no setup zone yet.",
      late: "The locked setups already ran: entering now would break the 1:2 reward-to-risk.",
      cooldown: "Cooling off for 4 hours after a stopped-out setup: no immediate re-entry.",
    } as Record<NoTradeKind, string>,
    watching: "Breakout levels being watched",
    watch: (tf: string, edge: "high" | "low", bars: number) => `${tf} ${bars}-bar ${edge}`,
    perTf: "Every chart",
    scannedAt: (iso: string) => `Scanned ${fmtUtcTime(iso)}`,
    previewOnChart: "The dashed lines on the chart are the projected plan.",
    showOnChart: "Show on chart",
    freeLevels: "Exact entry, stop, target and trigger price are Premium.",
    error: "The scan failed. Try again in a minute.",
    tooMany: "Too many scans in a minute: wait a moment.",
    untested: "No demonstrated edge (offline tests: about break-even, roughly 2 in 3 setups hit the stop). Setup Score is a checklist score, not a win rate.",
  },

  styles: {
    label: "Trading style",
    all: "All",
    empty: (style: string) => `No ${style} setups right now. Pick All to see every style.`,
  },

  nav: {
    label: "Sections",
    open: "Open the menu",
    close: "Close the menu",
    title: "Menu",
    categories: {
      dashboard: "Dashboard / Chart",
      trades: "Active trades",
      alerts: "Alerts & Telegram",
      settings: "Settings / Calculator",
    },
    links: {
      verdict: "Verdict",
      chart: "Chart",
      scenarios: "Buy now / sell now",
      trackRecord: "Track record",
      evidence: "Evidence & macro",
      active: "Active trades",
      pending: "Pending setups",
      alertSettings: "Alert settings & Telegram",
      signInAlerts: "Sign in to set up alerts",
      tradingSettings: "Trading mode, strategy & risk",
      calculator: "Position calculator",
    },
  },

  calculator: {
    title: "Position size & risk calculator",
    tip: "Picks the lot size so that, if the stop fills at its price, you lose no more than your risk amount. Gold: 1.00 lot = 100 oz, so a $1 move is $100 per lot. Lots are rounded down to the 0.01 step. Gaps and fast news can slip a stop further.",
    source: "Levels from",
    sourceActive: "Active setup",
    sourcePending: (tf: string, side: string) => `Pending · ${tf} ${side}`,
    sourceRunning: (tf: string, side: string) => `Running · ${tf} ${side}`,
    sourceCustom: "Custom",
    riskBy: "Risk",
    modePercent: "% of balance",
    modeFixed: "Fixed $",
    riskPercent: "Risk (%)",
    fixedAmount: "Risk amount ($)",
    fixedError: "Enter an amount of at least $1, e.g. 100 or 250.50",
    entry: "Entry price",
    stop: "Stop loss price",
    priceError: "Enter a price, e.g. 4,084.25",
    sameLevels: "The stop has to be at least $0.01 away from the entry.",
    reset: "Reset to the setup's levels",
    sideLong: "Buy · stop below the entry",
    sideShort: "Sell · stop above the entry",
    stillNeeded: "Still needed:",
    issue: {
      balance: "Enter your account balance (here, or under Position sizing at the top), or switch to a fixed $ amount.",
      fixed: "Enter the amount to risk, in $.",
      entry: "Enter the entry price.",
      stop: "Enter the stop loss price.",
      target: "Enter a take profit price to save this trade.",
    },
    fieldError: (field: string, error: string) => `${field}: ${error}`,
    lotSize: "Lot size",
    lotExact: (exact: string) => `${exact} lots exactly, rounded down to the 0.01 step`,
    totalRisk: "Total at risk",
    ofBalance: (pct: string) => `${pct}% of the balance`,
    profit2: "Potential profit (1:2)",
    slDistance: "SL distance",
    slValue: (usd: string, pips: string) => `${usd} · ${pips} pips`,
    targetsTitle: "Take-profit levels",
    target: (rr: number) => `TP 1:${rr}`,
    profit: "Profit",
    belowMinimum: (risk: string, budget: string) =>
      `Even the minimum 0.01 lot risks ${risk}, more than your ${budget} budget.`,
    pipNote: "1 pip = $0.10 · 1.00 lot = 100 oz ($100 per $1 move)",
    takeProfit: "Take profit price",
    targetError: "The take profit has to be beyond the entry, on the other side from the stop.",
    yourTarget: "Your TP",
    useLive: "Use current live price as entry",
    liveEntry: "Entry follows the live price",
    needTarget: "Enter a take-profit price to re-check the R:R at the live price.",
    remainingRr: "Remaining R:R",
    late: {
      optimal: { title: "Optimal entry", text: "Still a good entry: the reward left is at least 1.5× the risk." },
      reduced: { title: "Reduced potential", text: "The R:R has dropped under 1:1.5 since the plan was made. Expect less from this trade." },
      "too-late": { title: "Too late · do not enter", text: "The entry zone is missed: the risk to the stop now outweighs the reward left." },
    } satisfies Record<LateStatus, { title: string; text: string }>,
    pastStop: "The price is already past the stop loss: this setup is invalidated.",
    pastTarget: "The price has already reached the take profit: the move is over.",
    cutoff: (price: string) =>
      `For this setup, the absolute cutoff price (1:1 R:R) is ${price}. Do not enter if the price passes this level.`,
    optimalCutoff: (price: string, long: boolean) => `Optimal entry (1:1.5 or better) remains ${long ? "below" : "above"} ${price}.`,
  },

  saved: {
    save: "Save as active trade (TP/SL alerts)",
    saving: "Saving…",
    savedOk: "Saved to Active trades",
    already: "Already saved",
    saveFailed: "Couldn't save the trade. Try again.",
    tooMany: (n: number) => `You already have ${n} open saved trades. Close one first.`,
    premium: "Saving trades with TP/SL alerts is a Premium feature.",
    track: "Save for TP/SL alerts",
    tracked: "Saved · TP/SL alerts",
    title: "Saved trade",
    custom: "Custom levels",
    savedAt: (time: string) => `saved ${time}`,
    close: "Close",
    closeLabel: (side: string, entry: string) => `Close the ${side} trade from ${entry}`,
    closeConfirm: "Mark this trade closed? It won't alert any more.",
    closeYes: "Close it",
    closeNo: "Keep",
    closeFailed: "Couldn't close it. Try again.",
    recent: "Recently closed",
    reason: {
      tp: (price: string) => `TP hit at ${price}`,
      sl: (price: string) => `SL hit at ${price}`,
      manual: "Closed by you",
    },
    alertSent: "Telegram alert sent",
    alertsOff: "TP/SL alerts go to Telegram: turn on the bell and connect Telegram (chart header).",
    watching: "Watched in the background: a Telegram alert when the price reaches the SL or TP.",
    telegram: {
      hit: (level: "TP" | "SL", price: string) => `Alert: XAU/USD hit your ${level} at ${price}`,
      detail: (side: string, entry: string, sl: string, tp: string) => `${side} · entry ${entry} · SL ${sl} · TP ${tp}`,
      closed: "The trade is marked closed on your dashboard.",
    },
  },

  gauge: {
    title: "Market direction",
    label: (dir: "bullish" | "bearish" | "neutral", pct: number): string =>
      dir === "bullish" ? `Bullish ${pct}%` : dir === "bearish" ? `Bearish ${pct}%` : "Neutral · mixed signals",
    sub: (dir: "bullish" | "bearish" | "neutral"): string =>
      dir === "neutral"
        ? "The weighted evidence is close to evenly split."
        : `Strength of the ${dir === "bullish" ? "bullish" : "bearish"} lean: 50% = no lean, 100% = every input fully ${dir === "bullish" ? "bullish" : "bearish"}. A score, not the odds of a move.`,
    tip: "A fixed point system: the technical agent gives up to 60 points (trend, momentum, order blocks and sweeps, long-term EMAs) and the fundamental agent up to 40 (dollar and 10-year yield). A US release within 48 hours shrinks the score by up to 30%. The % shows how strong the lean is (50 + points ÷ 2), not the chance of a price move.",
    technical: (pts: string, max: number) => `Technical ${pts} / ${max}`,
    fundamental: (pts: string, max: number) => `Fundamental ${pts} / ${max}`,
    calendar: (pct: number, name: string, hours: number | null) =>
      `News discount −${pct}% (${name}${hours === null ? "" : hours <= 0 ? " just released" : ` in ${hours} h`})`,
    beforeDiscount: (pts: string) => `${pts} points before the news discount`,
    points: (pts: string) => `${pts} points`,
    scale: { bear: "Bearish 100%", neutral: "Neutral", bull: "Bullish 100%" },
    aria: (label: string, pts: string) => `Direction score: ${label} (${pts} points out of ±100)`,
  },

  techPanel: {
    rowName: {
      d1Trend: "Daily trend",
      h1Trend: "Hourly trend",
      macd: "MACD momentum",
      rsi: "RSI momentum",
      structure: "Order blocks & sweeps",
      emaLong: "Long-term EMAs",
    } as Record<string, string>,
    noData: "No data",
    details: "Details (English)",
    obBelow: (n: number) => `H1 order blocks below: ${n}`,
    sweepsBelow: (n: number) => `Liquidity sweeps below: ${n}`,
    obAbove: (n: number) => `H1 order blocks above: ${n}`,
    sweepsAbove: (n: number) => `Liquidity sweeps above: ${n}`,
    active: "active",
    noStructure: "No active order blocks or sweeps near price",
    ema: (side: "above" | "below", period: number) => `${side === "above" ? "Above" : "Below"} ${period}-day EMA`,
    structureTip: "Unmitigated hourly order blocks and liquidity sweeps within a day's range. Below price they are demand that can hold a dip (bullish); above, supply that can cap a rally (bearish).",
    emaTip: "Price against the 100- and 200-day moving averages: the market's long-term trend lines.",
    atr: (v: string) => `Daily range (ATR): ${v}`,
  },

  macroPanel: {
    effect: { bullish: "Bullish for gold", bearish: "Bearish for gold", neutral: "Neutral for gold" },
    timeline: "Release timeline · next 7 days",
    empty: "No scheduled US releases in the next 7 days.",
    in: (d: string) => `in ${d}`,
    released: "released",
    discounting: "Discounting the score now",
    details: "Details (English)",
  },

  admin: {
    navLink: "Admin Dashboard",
    title: "Admin dashboard",
    back: "Back to dashboard",
    signedInAs: (email: string) => `Signed in as ${email}`,
    checking: "Checking access…",
    notify: {
      title: "Trade alerts setup",
      refresh: "Check again",
      checking: "Checking…",
      telegram: "Telegram bot",
      token: "Bot token (TELEGRAM_BOT_TOKEN)",
      secret: "Webhook secret (TELEGRAM_WEBHOOK_SECRET)",
      secretState: {
        ok: "Set",
        missing: "Missing: the webhook refuses every message, so the bot can't reply",
        short: "Shorter than 24 characters",
        "bad-chars": "Telegram allows only A-Z a-z 0-9 _ -",
      } as Record<"ok" | "missing" | "short" | "bad-chars", string>,
      bot: "Bot",
      set: "Set",
      missing: "Missing",
      webhook: "Webhook (what Telegram has on file)",
      webhookNone: "Not set: Telegram doesn't know where to send the bot's messages.",
      webhookOther: (url: string): string => `Points somewhere else: ${url}`,
      webhookOk: "Points to this site",
      lastError: (msg: string, at: string): string => `Last delivery error: ${msg} (${at})`,
      pending: (n: number): string => `${n} message(s) waiting to be delivered`,
      connect: "Connect the webhook",
      connectHint: "Tells Telegram to send the bot's messages to this site, with the secret. Needs the token and the secret.",
      connectOk: "Webhook connected. Send /start to the bot to check.",
      connectFailed: (e: string): string => `Telegram refused: ${e}`,
      firebase: "Firebase push",
      web: "Web config (built into the page)",
      webOk: "All set in this build",
      webMissing: (names: string): string => `Missing in this build: ${names}`,
      server: "Server key (FIREBASE_SERVICE_ACCOUNT)",
      serverState: {
        ok: "Accepted by Google",
        missing: "Missing",
        "not-json": "Not valid JSON (or base64 of the JSON file)",
        incomplete: "The JSON lacks project_id, client_email or private_key",
        rejected: "Google refused it",
      } as Record<"ok" | "missing" | "not-json" | "incomplete" | "rejected", string>,
      project: (p: string): string => `project ${p}`,
      projectMismatch: (web: string, server: string): string =>
        `The web config is for project "${web}" but the server key for "${server}": both must come from the same Firebase project.`,
      redeploy: "Changed a variable? It takes effect after a redeploy: Vercel → Deployments → ⋯ → Redeploy.",
      failed: "Couldn't load the setup check.",
    },
    summary: {
      total: "Users",
      premium: "Premium",
      free: "Free",
      onPage: "on this page",
      registered: (n: number) => `${n} registered in total`,
    },
    users: {
      title: "User management",
      caption: "Registered users, their plan and actions",
      search: "Search by email",
      searchLabel: "Search users by email",
      columns: {
        email: "Email",
        registered: "Registered (UTC)",
        status: "Status",
        confirmed: "Confirmed",
        lastSignIn: "Last sign-in (UTC)",
        actions: "Actions",
      },
      never: "Never",
      confirmedYes: "Email confirmed",
      confirmedNo: "Email not confirmed",
      adminBadge: "Admin",
      free: "Free",
      premium: "Premium",
      empty: "No registered users yet.",
      noMatch: (q: string) => `No users on this page match “${q}”.`,
      loadError: "Couldn't load users.",
      retry: "Retry",
      prev: "Previous",
      next: "Next",
      page: (n: number) => `Page ${n}`,
      planSet: (when: string, by: string | null) => `Set ${when}${by ? ` by ${by}` : ""}`,
    },
    actions: {
      grant: "Grant Premium",
      revoke: "Revoke Premium",
      confirmGrant: (email: string) => `Grant Premium to ${email}?`,
      confirmRevoke: (email: string) => `Revoke Premium from ${email}?`,
      confirmNote: "The change applies at their next sign-in or token refresh (within an hour).",
      confirm: "Confirm",
      cancel: "Cancel",
      working: "Saving…",
      granted: (email: string) => `${email} is now Premium.`,
      revoked: (email: string) => `${email} is back on Free.`,
      failed: (msg: string) => `Couldn't update the plan: ${msg}`,
    },
  },

  decision: {
    wait: "Neutral (Wait)",
    side: (long: boolean): string => (long ? "Buy" : "Sell"),
    waitHeadline: "Choppy or neutral market: no trade",
    waitBody:
      "No timeframe has a strong enough trend with a qualifying pattern right now. Protect your capital: no entry, stop loss or take profit is shown until a setup appears.",
    gatesTitle: "What was checked",
    gateChart: (tf: string, dirTf: string) => `${tf} chart · trend from ${dirTf}`,
    gateTrend: { up: "Uptrend", down: "Downtrend", none: "No trend" } as Record<"up" | "down" | "none", string>,
    gateAdx: (adx: string, rising: boolean) => `ADX ${adx}, ${rising ? "rising" : "not rising"}`,
    gateTradeAdx: (adx: string) => `chart ADX ${adx}`,
    noData: "No data",
    rule: "A trade needs: the higher chart's ADX above 25 and rising, with its close on the trade's side of its 20 EMA; the chart's own ADX above 22; a setup from the books (Murphy, Lien), closing within 2 ATR of the 20 EMA; a spread of at most 15% of the risk; and reward at least twice the risk after spread. Scalp and day charts skip 30 min before to 15 min after CPI, FOMC and payrolls; 1m, 5m and 15m skip 00:00-07:00 UTC.",
    setupTitle: "Active setup",
    pattern: {
      flag: (long: boolean): string => (long ? "Bull flag breakout" : "Bear flag breakdown"),
      "false-breakout": (long: boolean): string => (long ? "False-breakout filter (20-bar high)" : "False-breakout filter (20-bar low)"),
      "perfect-order": (long: boolean): string => (long ? "Perfect order (bullish)" : "Perfect order (bearish)"),
      "spike-high1": (long: boolean): string => (long ? "Breakout spike, first pullback (High 1)" : "Breakdown spike, first pullback (Low 1)"),
      "high2-ema": (long: boolean): string => (long ? "High 2 pullback to the 20 EMA" : "Low 2 rally to the 20 EMA"),
      "range-bounce": (long: boolean): string => (long ? "Range bounce off support" : "Range rejection at resistance"),
    } satisfies Record<SetupPattern, (long: boolean) => string>,
    source: {
      flag: "Murphy",
      "false-breakout": "Kathy Lien",
      "perfect-order": "Kathy Lien",
      "spike-high1": "Al Brooks",
      "high2-ema": "Al Brooks",
      "range-bounce": "Murphy · Lien",
    } satisfies Record<SetupPattern, string>,
    triggered: (tf: string, dirTf: string, time: string) => `${tf} chart, trend confirmed on ${dirTf} · triggered ${time}`,
    entry: "Entry",
    stopLoss: "Stop loss",
    takeProfit: "Take profit",
    rr: "Reward : risk",
    lots: (lots: string) => `${lots} lot for your risk`,
    lock: "Set & Forget: the signal is active, so make no changes until the stop loss or take profit is hit.",
    signIn: "Sign in to see the setup's entry, stop loss and take profit.",
  },

  strategy: {
    label: "Strategy",
    explain:
      "Strict Trend trades only confirmed trends, with the setups of the books (Murphy's flag, Lien's false breakout and perfect order): few setups, the most selective. Active / Range also trades sideways markets: a bounce off a tested support or resistance while ADX is below 20, when its confidence checklist scores 60 or more. Alerts are sent for Strict Trend setups only; Active / Range setups are for analysis. The dashboard opens on the server's primary engine.",
    name: { multi: "Multi-Strategy", trend: "Strict Trend", range: "Active / Range" } as Record<"multi" | "trend" | "range", string>,
    tip: {
      multi: "Regime-aware: trend, range, breakout and reversal strategies; one decision, BUY and SELL conflicts wait.",
      trend: "Only with a confirmed trend (higher chart ADX above 25 and rising, chart ADX above 22).",
      range: "Sideways markets: bounces off support and resistance while ADX is below 20.",
    } as Record<"multi" | "trend" | "range", string>,
    primaryTag: "Primary",
    multiNote: (primary: boolean): string =>
      primary
        ? "Primary engine: its decision is the headline BUY / SELL / WAIT and the Telegram trade signal."
        : "Not the primary engine: it didn't pass its out-of-sample validation on MT5 data. Shown so it can be followed and forward-tested; Telegram follows the primary engine.",
    rangeNote: "Range mode: more setups in sideways markets, less selective than Strict Trend. Confidence is a checklist score, not a win probability. Range setups are alerted too, with their confidence score.",
  },

  range: {
    waitHeadline: "No range bounce right now",
    waitBody: "No chart shows a clean sideways range with price rejecting its support or resistance at a bar close. No entry, stop loss or take profit until one does.",
    gateRange: (support: string, resistance: string, ts: number, tr: number): string => `Range ${support} – ${resistance} · support tested ${ts}×, resistance ${tr}×`,
    gateRangeHidden: (ts: number, tr: number): string => `Range found · support tested ${ts}×, resistance ${tr}×`,
    gateNoRange: "No clean range",
    gateAdx: (adx: string): string => `chart ADX ${adx}`,
    rule:
      "A range trade needs: the chart's ADX below 20, a support or resistance tested at least twice, a rejection candle there at the bar close, reward at least twice the risk after spread, a confidence score of 60 or more, and no confirmed trend on the higher chart against it.",
    confidence: "Confidence",
    confidenceTip: "A checklist score: fixed points for each condition. It is not a measured probability of winning.",
    part: {
      touches: (v: string): string => `Level tested ${v}×`,
      adx: (v: string): string => `ADX ${v} (quiet market)`,
      rejection: (v: string): string => `Closed ${v}% of the way up its bar (rejection)`,
      room: (v: string): string => `Reward ${v}× the risk`,
      rsi: (v: string): string => `RSI ${v} at the level`,
      width: (v: string): string => `Range ${v} ATR wide`,
    } as Record<"touches" | "adx" | "rejection" | "room" | "rsi" | "width", (v: string) => string>,
    condTouch: (tf: string, price: string, long: boolean): string =>
      long ? `A ${tf} bar dips to ${price} or lower (tests the support)` : `A ${tf} bar rises to ${price} or higher (tests the resistance)`,
    condClose: (from: string, to: string, long: boolean): string =>
      long ? `…and closes back up between ${from} and ${to}, in the upper half of the bar` : `…and closes back down between ${from} and ${to}, in the lower half of the bar`,
    condAdx: (tf: string, adx: string): string => `The ${tf} chart's ADX stays below 20 (now ${adx})`,
    condDir: (dirTf: string): string => `The ${dirTf} chart doesn't turn into a trend against it`,
    condConfidence: (n: string): string => `Confidence at least 60 (${n} at the zone's edge)`,
    stopNote: "The stop sits below the bar's low: a deeper dip moves it with it.",
    triggered: (tf: string, dirTf: string, time: string): string => `${tf} chart in a range, no trend against it on ${dirTf} · triggered ${time}`,
  },

  trades: {
    activeTitle: "Active trades",
    pendingTitle: "Pending setups",
    live: "Live",
    long: "Long",
    short: "Short",
    signalTrade: "Signal trade",
    setupId: "Setup ID",
    entry: "Entry",
    current: "Current",
    stopLoss: "Stop loss",
    takeProfit: "Take profit",
    floating: "Floating P&L",
    perOz: (v: string): string => `${v} per oz`,
    rMultiple: (r: string): string => `${r} R`,
    money: (amount: string, lots: string): string => `${amount} on ${lots} lot`,
    status: { profit: "In profit", loss: "In drawdown", flat: "At entry" } as Record<"profit" | "loss" | "flat", string>,
    toTarget: (pct: string): string => `${pct}% of the way to the take profit`,
    toStop: (pct: string): string => `${pct}% of the way to the stop loss`,
    triggered: (time: string): string => `Triggered ${time}`,
    activeEmpty: "No open trades. A trade opens when a pending setup's bar closes inside its entry zone.",
    activeSignIn: "Sign in to follow the active trade's entry, stop loss, take profit and P&L live.",
    zone: "Entry zone",
    zoneOpen: (from: string, long: boolean): string => (long ? `${from} or higher` : `${from} or lower`),
    levelsAt: "If filled at the zone's edge",
    rr: "R:R",
    closesIn: (left: string): string => `closes in ${left}`,
    conditions: "Triggers when",
    condClose: (tf: string, from: string, long: boolean): string =>
      long ? `A ${tf} bar closes at or above ${from}` : `A ${tf} bar closes at or below ${from}`,
    condCap: (to: string, long: boolean): string =>
      long ? `…but not above about ${to}: beyond it reward falls under 2× risk and the setup is skipped` : `…but not below about ${to}: beyond it reward falls under 2× risk and the setup is skipped`,
    condTime: (time: string): string => `That bar closes at ${time}; if it doesn't close in the zone, this setup is re-checked on the next bar`,
    condTrend: (dirTf: string, up: boolean, adx: string): string =>
      `The ${dirTf} trend stays ${up ? "up" : "down"}: ADX ${adx}, above 25 and rising, close ${up ? "above" : "below"} its 20 EMA`,
    condAdx: (tf: string, adx: string): string => `The ${tf} chart's ADX stays above 22 (now ${adx})`,
    inZone: "Price is inside the zone now",
    away: (d: string): string => `${d} from the zone`,
    pastZone: (long: boolean): string => (long ? "Price is above the zone: a close here is skipped" : "Price is below the zone: a close here is skipped"),
    pendingEmpty: "No setup is waiting for a close right now.",
    noTrend: "No chart in this mode has a confirmed trend (higher chart ADX above 25 and rising, on the right side of its 20 EMA), so nothing can trigger.",
    noPattern: "The trend is there, but no pattern is ready to trigger on the next close.",
    pendingSignIn: "Sign in to see each setup's entry zone, stop loss and take profit.",
    oneAtATime: "A trade is running. A setup that triggers now is alerted and shown under Active trades as a new trade, next to it.",
  },

  alerts: {
    on: "Alerts on",
    off: "Alerts off",
    title: "Trade alerts",
    open: "Alert settings",
    master: "Alerts",
    masterHint: "A notification when a trade setup triggers, even with Gold Desk closed.",
    device: "This device",
    deviceOn: "Push notifications on",
    deviceOff: "Not registered yet",
    deviceRegister: "Turn on for this device",
    deviceBlocked: "Notifications are blocked for this site. Allow them in the browser's site settings.",
    deviceUnsupported: "This browser can't receive push (on iPhone, add Gold Desk to the Home Screen first).",
    deviceUnavailable: "Push notifications aren't set up on this site yet.",
    telegram: "Telegram",
    telegramConnect: "Connect Telegram",
    telegramWaiting: "Press Start in Telegram, then come back here.",
    telegramOpen: "Open Telegram",
    telegramManual: "Start didn't connect? Send this to the bot:",
    copy: "Copy",
    copied: "Copied",
    telegramLinked: (username: string | null): string => (username ? `Connected as @${username}` : "Connected"),
    telegramDisconnect: "Disconnect",
    telegramUnavailable: "Telegram isn't set up on the server yet.",
    failed: "Couldn't save. Try again.",
    close: "Close",
    premiumTitle: "Premium feature",
    premiumHint: "Trade alerts by push notification and Telegram come with Premium. They arrive the moment a setup triggers, even with Gold Desk closed.",
    upgrade: "Upgrade to Premium",
    upgradeContact: "To upgrade, contact the Gold Desk admin.",
  },

  telegramBot: {
    linked: "✅ Telegram is connected to Gold Desk. You'll get a message here when a trade setup triggers, while alerts are on in the dashboard (🔔). Send /stop to disconnect.",
    expired: "This link has expired or was already used. In Gold Desk, open 🔔 → Connect Telegram for a new one.",
    howTo: "To get Gold Desk trade alerts here, open the dashboard, tap 🔔 → Connect Telegram, and press Start on the link it opens. Or send the /connect command shown there.",
    help: "Commands: /status shows whether this chat is connected, /stop disconnects it, /connect <code> links it (the code is in Gold Desk under 🔔 → Connect Telegram).",
    stopped: "Disconnected. You won't get alerts here any more; connect again from the 🔔 in Gold Desk.",
    notLinked: "This chat isn't connected to a Gold Desk account.",
    statusOn: "Connected. Alerts are on.",
    statusOff: "Connected, but alerts are off. Turn them on with the 🔔 in Gold Desk.",
    failed: "Couldn't connect right now. Open the link again in a minute.",
    premiumRequired: "Trade alerts are a Premium feature, and this account isn't Premium. Upgrade in Gold Desk (🔔), then connect again.",
  },

  advisor: {
    title: "Beginner Tip",
    region: "Advice for beginners",
    hold: "The market is currently unpredictable. The safest thing to do right now is to wait and protect your money.",
    buy: "The algorithm sees an upward trend. If you decide to Buy, please make sure your 'Stop loss' is set in your broker app to prevent large losses if the market suddenly drops.",
    sell: "The algorithm sees a downward trend. If you decide to Sell, remember to use proper position sizing and always set a 'Stop loss'.",
    rangeBuy: "Price bounced off the bottom of a sideways range. Range trades are less selective than trend trades: keep the size small and always set the 'Stop loss', because ranges do break.",
    rangeSell: "Price turned down at the top of a sideways range. Range trades are less selective than trend trades: keep the size small and always set the 'Stop loss', because ranges do break.",
  },

  activity: {
    title: "Market activity",
    note: "What the market is doing right now, on closed 5m and 15m bars. These are observations, not BUY or SELL signals: they are never alerted and they don't change the verdict.",
    unavailable: "No real-time MT5 data: market activity paused.",
    none: "No notable activity in the last few hours.",
    noLive: "Nothing developing or confirmed right now.",
    resolved: (n: number): string => `Recently resolved (${n}): invalidated or expired`,
    kind: {
      rejection: "Rejection",
      "momentum-shift": "Momentum shift",
      "range-edge": "Range-edge interaction",
    },
    status: { developing: "Developing", confirmed: "Confirmed event", invalidated: "Invalidated", expired: "Expired" },
    detected: "Detected",
    detectionPrice: "Price",
    reference: "Reference level",
    cancel: "Invalidation",
    merged: (n: number): string => `+${n} similar merged`,
    twoWay: "Two-way / choppy",
    twoWayText: (n: number, kinds: string, low: string, high: string): string => `${n} opposite events in a short time (${kinds}) between ${low} and ${high}: the market is going both ways.`,
    twoWayLocked: (n: number, kinds: string): string => `${n} opposite events in a short time (${kinds}): the market is going both ways.`,
    levelsLocked: "Price levels are Premium.",
    statsTitle: "How reliable each event type has been",
    statsCols: { event: "Event", tf: "Chart", sample: "Sample", rate: "Followed through first", baseline: "Random", net: "Net after costs", verdict: "Reading" },
    tooFew: "Too few to judge",
    noEdge: "Not distinguishable from random",
    above: "Above random",
    below: "Below random",
    statsNote:
      "Followed through first = price moved $5 in the direction of the reaction (back from a swept level, with an expansion bar, with a momentum shift) before $5 the other way. A coin flip scores 50%; “above” / “below random” only when the difference is statistically clear (about 95% confidence). Net after costs = that symmetric $5 test after $0.47 costs per event: a measurement, not a trading strategy.",
  },

  multi: {
    title: "Strategy overview",
    shadow: "Shadow mode",
    shadowNote:
      "The five new strategies are shown here for evaluation only: not alerted, and not part of the headline verdict, which comes from the Strict Trend engine.",
    live: "Live",
    liveNote: "The owner has marked this multi-strategy decision as live. The headline verdict above still comes from the Strict Trend engine; alerts go out only for the strategies switched on for alerts.",
    unavailable: "No real-time MT5 data: no strategy signals (WAIT).",
    primaryRegime: "Market regime",
    heldBars: (n: number) => `held ${n} bar${n === 1 ? "" : "s"}`,
    volatility: "Volatility",
    volState: { calm: "Calm", normal: "Normal", elevated: "Elevated", high: "High" },
    regimeLabel: "Regime",
    regime: { trending: "Trending", ranging: "Ranging", breakout: "Breakout", reversal: "Reversal / transition", "high-volatility": "High volatility", unclear: "Unclear" },
    regimeHint: {
      trending: "Trend strategies and continuation setups only.",
      ranging: "Mean reversion and range-edge sweeps only.",
      breakout: "Breakouts, volatility expansion and continuation patterns, in the breakout's direction.",
      reversal: "The trend's structure broke: sweeps, gaps and expansions in the new direction only.",
      "high-volatility": "Stricter spread, risk and candle filters; no breakout chasing.",
      unclear: "No strategy suits it: wait.",
    },
    timeframe: "Timeframe",
    triggered: "Triggered",
    why: "Why",
    verdictTitle: "Multi-strategy decision",
    verdict: { BUY: "Buy", SELL: "Sell", WAIT: "Wait" },
    signal: "Signal from",
    supporting: "Supporting confirmations",
    conflict: "Conflict",
    rejected: (n: number) => `Rejected setups (${n})`,
    rejectedNone: "No setup was rejected.",
    modules: "Strategy modules",
    moduleState: { active: "Active", inactive: "Inactive", disabled: "Off" },
    alertsOn: "alerts on",
    alertsOff: "alerts off",
    zones: "What the modules are watching",
    zoneKind: { fvg: "Fair value gaps", liquidity: "Liquidity levels", "asian-range": "Asian session range", range: "Range boundaries", compression: "Volatility squeeze" },
    noZones: "Nothing to watch right now.",
    performance: "Strategy performance",
    noPerformance: "The new strategies have no live track record yet, and their historical tests haven't shown a reliable edge. Treat them as context, not as signals.",
    engineLabel: "Primary engine",
    paperBanner:
      "Paper / analysis view: the Multi-Strategy engine is being forward-tested and is NOT the production signal. Its setups aren't alerted. The production decision comes from Strict Trend.",
    engineName: { multi: "Multi-strategy", legacy: "Strict Trend" },
    engineNote: {
      multi: "This decision is the dashboard's headline BUY / SELL / WAIT and the Telegram trade signal.",
      legacy: "The headline comes from the Strict Trend engine. The multi-strategy engine didn't pass its out-of-sample validation; it's shown here so it can be forward-tested.",
    },
    confidence: "Regime confidence",
    confLevel: { high: "High", medium: "Medium", low: "Low" },
    confReadings: (met: number, total: number): string => `${met} of ${total} readings agree`,
    confNote: "A count of the regime's own readings, not a probability.",
    triggeredLine: (tf: string, regime: string, time: string): string => `${tf} chart · ${regime} market · triggered ${time}`,
    tier: (x: string): string => `Tier ${x}`,
    tierNote: "An ordinal tier from explicit rules (trading with the regime, its confidence, distinct confirmations, net reward-to-risk), not a probability.",
    openSignals: "Open signals",
    mgmtPhase: { initial: "initial stop", breakeven: "break-even (net)", lock: "profit locked", trail: "trailing" },
    mgmtStop: (p: string, phase: string): string => `Stop now ${p} (${phase})`,
    mgmtAdvice: "Exit suggested",
    noOpen: "No open signal from the engine.",
    nowR: (r: string): string => `${r}R now`,
    maxR: (r: string): string => `best ${r}R`,
    breakEven: "Break-even reached: the stop can move to the entry.",
    trail: (p: string): string => `Trailing stop ${p}`,
    otherSetups: "Other detected setups",
    guardTitle: "Risk guard",
    guardOk: (todayR: string, streak: number): string => `Today ${todayR}R on closed signals · ${streak} loss${streak === 1 ? "" : "es"} in a row`,
    guardBlocked: "New signals paused",
    waitHeadline: "No multi-strategy signal right now",
    waitBody: "No strategy suited to the current market regime has a validated setup. No entry, stop loss or take profit until one does.",
    preSignals: (n: number): string => `${n} pre-signal${n === 1 ? "" : "s"} developing: see the Strategy overview.`,
    watch: {
      title: "PRE-SIGNAL · watchlist",
      notATrade: "Not a trade signal. A setup may be forming: nothing to do until it confirms. A confirmed setup comes as a separate trade alert.",
      bothSides: "Either direction",
      buySide: "Possible BUY",
      sellSide: "Possible SELL",
      kind: {
        compression: "Volatility squeeze",
        "range-edge": "At a range edge",
        "repeated-rejection": "Repeated rejection",
        divergence: "Momentum divergence",
        "fvg-pending": "Unfilled fair value gap",
        "asian-pending": "Asian range set",
        "structure-shift": "Structure shift",
      },
      since: "Since",
      seen: "Seen so far",
      confirms: "Confirms if",
      cancels: "Cancelled if",
      status: { early: "Pre-signal", confirmed: "Confirmed", invalidated: "Invalidated" },
      none: "No developing setup right now.",
      locked: "What would confirm or cancel each one is Premium.",
    },
    perfTitle: "Strategy performance (backtest, out-of-sample)",
    perfPeriod: (from: string, to: string, source: string): string => `${from} → ${to}, ${source}; spread, commission and slippage included, exits on 1-minute bars. Past results don't predict future results.`,
    perfCols: { system: "System", trades: "Trades", win: "Win", pf: "PF", exp: "Avg R" },
    perfOriginal: "Original (Strict Trend)",
    perfMulti: "Multi-strategy (optimized)",
    perfFailed: "Validation not met: the original engine stays primary.",
    perfFailedPrimary: "Validation not met, but this engine has been made primary on this server (DECISION_ENGINE=multi).",
    perfPassed: "Validation passed.",
    levelsPremium: "Levels are Premium",
    entry: "Entry",
    stop: "SL",
    target: "TP",
    rr: "R:R",
  },

  tier: {
    free: "Free",
    premium: "Premium",
    upgrade: "Upgrade to Premium",
    seePlans: "See plans",
    plansLink: "Plans",
    lockedLevels: (min: number) =>
      `Live entry, stop loss and take profit are Premium. On Free they're revealed in the track record once the setup closes or after ${min} minutes.`,
    lockedBreakdown: "The per-timeframe breakdown (ADX, trend and strength on every chart) is a Premium feature.",
    freeBanner: (min: number) =>
      `Free plan: you see that a setup fired; its levels unlock after it closes or ${min} minutes, and the full track record is public. Premium gets every setup instantly, with alerts.`,
    delayedCard: (min: number, time: string) => `Delayed (Free) · levels unlock after close or ${min}m (by ${time} UTC)`,
    devPreview: "Dev preview tier (not in production)",
    devAuto: "Account",
  },

  verified: {
    title: "Strict Trend track record",
    badge: "100% Verified & Unedited Track Record",
    badgeNote:
      "Every Strict Trend setup the engine triggers is logged by the server from broker data and scored on the same data. The log is append-only: setups can't be edited or deleted, and losses count like wins.",
    since: (date: string) => `Recording since ${date}`,
    loading: "Loading the track record…",
    totalSetups: "Setups",
    winRate: "Win rate",
    winsLosses: (w: number, l: number) => `${w} wins, ${l} losses`,
    noneClosed: "None closed yet",
    netR: "Net result",
    netRNote: "Sum of closed setups, in R",
    profitFactor: "Profit factor",
    profitFactorNote: "R won ÷ R lost",
    noLossesYet: "No losses yet",
    open: "Running",
    openNote: "Stop or target not touched yet",
    statsNote:
      "Lifetime statistics over every recorded setup, the same on every plan. A win scores the setup's reward-to-risk (spread included), a loss −1R; a bar touching both counts as a loss. Past results don't predict future results.",
    caption: "Recorded setups, newest first",
    detected: "Detected (UTC)",
    setup: "Setup",
    alignment: "Alignment",
    levels: "Entry / SL / TP",
    rr: "R:R",
    status: "Status",
    result: "Result",
    statusName: { open: "Running", delayed: "Delayed (Free)", closed: "Closed" } satisfies Record<"open" | "delayed" | "closed", string>,
    outcome: { OPEN: "Open", WIN: "Win", LOSS: "Loss" } satisfies Record<"OPEN" | "WIN" | "LOSS", string>,
    unlocks: (time: string) => `Unlocks by ${time} UTC`,
    historyNote: (days: number) =>
      `Free shows the last ${days} days of individual setups. The lifetime statistics above cover every setup ever recorded.`,
    loadMore: "Load older setups",
    empty: "No setup recorded yet. Setups are logged from the broker's live data as they trigger.",
    breakdownTitle: "8-timeframe breakdown at the trigger",
    basis: (b: string) => `Prices: ${b}`,
    alignedHelp: "Charts (of 8) whose leading DI and side of the 20 EMA point the setup's way at the trigger.",
  },

  plans: {
    title: "Gold Desk plans",
    subtitle:
      "Two plans, one engine and one public track record. Premium receives every Strict Trend setup the moment it triggers.",
    monthly: "Monthly",
    annual: "Annual",
    save: (pct: number) => `Save ${pct}%`,
    perMonth: "/ month",
    perYear: "/ year",
    annualEquivalent: (monthly: string) => `${monthly} a month, billed yearly`,
    freeName: "Free",
    freeTagline: "Delayed setups and the complete public track record.",
    premiumName: "Premium",
    premiumTagline: "Every setup in real time, with Telegram and push alerts.",
    yourPlan: "Your plan",
    createFree: "Create free account",
    openDashboard: "Open the dashboard",
    getPremium: "Get Premium",
    checkoutSoon: "Checkout opens soon",
    checkoutSoonNote: "Online checkout isn't connected yet. Until it is, Premium is activated by the Gold Desk team.",
    compareTitle: "Free vs Premium",
    feature: "Feature",
    rows: [
      { label: "Signal delivery", free: "30–60 min delayed", premium: "Instant, 0.1s real-time" },
      { label: "Notifications (Push / Telegram)", free: "None", premium: "Instant alert on every signal" },
      { label: "SL / TP / R:R levels", free: "Revealed after signal closes", premium: "Ready immediately at open" },
      { label: "Timeframe details", free: "\"8/8 Aligned\" summary only", premium: "Full 8-timeframe technical & macro breakdown" },
      { label: "Signal history", free: "Last 7 days (+ full lifetime P&L stats)", premium: "Complete historical archive & analytics" },
      { label: "Platform access", free: "Web", premium: "Web, Telegram Bot & App" },
    ],
    sameEngine:
      "Both plans see the same setups from the same engine (5 Strict Trend setups, 8 timeframes, reward at least 2× risk). Premium changes when you see them, not what they are.",
    back: "Back to the dashboard",
  },

  legal: {
    title: "Risk & jurisdiction notice",
    tool:
      "Gold Desk is an automated technical market-structure and price-action analytics tool. It is not personalized financial or investment advice, and nothing on it is a recommendation to buy or sell any instrument.",
    risk:
      "Trading XAUUSD (gold), especially with leverage, carries substantial risk and can lose more than your deposit. Past results, including this track record, do not guarantee future results.",
    jurisdiction:
      "You are responsible for deciding whether trading is appropriate for you and for complying with the financial laws and regulations of your country.",
    short:
      "Gold Desk is an automated technical analytics tool, not financial advice. Trading XAUUSD carries substantial risk. You are responsible for complying with your local regulations.",
    ack: "I understand that Gold Desk is an analytics tool, not financial advice, that trading XAUUSD carries substantial risk, and that I'm responsible for complying with my local regulations.",
    telegramFooter: "Automated technical analytics, not financial advice. Trading XAUUSD carries substantial risk.",
  },

  tip: {
    label: (term: string) => `What is ${term}?`,
    conviction: "The size of the direction score: |points| out of 100. 0 = no lean, 100 = every input fully on one side.",
    timeframe: "A trade planned on 1-hour candles, usually held from a few hours to a few days.",
    stopLoss: "The price where the trade closes automatically to cap your loss if the market moves against you.",
    entryZone: "The price range where opening the trade gives the planned stop and targets their best reward for the risk.",
    takeProfit: "The price where the trade closes to lock in profit: target 1 comes first, target 2 is further out.",
    ema: "Exponential moving average: the average price of recent candles, weighted toward the newest, used to read the trend.",
    macd: "Momentum indicator comparing a fast and a slow moving average; above its signal line means momentum is turning up.",
    rsi: "Relative Strength Index, 0–100: above 70 is stretched to the upside, below 30 stretched to the downside.",
    atr: "Average True Range: how far gold typically moves in a day, used to size stops so normal noise doesn't hit them.",
    sr: "Recent swing lows (support) and highs (resistance) where price has turned before.",
    winProbability: "The estimated chance that price reaches target 1 before it reaches the stop.",
    rewardToRisk: "How many dollars you stand to make for every dollar you risk.",
    expectedValue: "The average result per trade if you took this setup many times, in multiples of the amount risked (R).",
    maxProfit: "What you make if price reaches target 2, at the selected position size.",
    maxLoss: "What you lose if price reaches the stop loss, at the selected position size.",
    positionSize: "1 lot is 100 ounces of gold; a bigger size means a bigger profit or loss for every $1 move.",
    riskScore: "0–100 summary of how likely this trade is to lose and how badly, built from the factors listed below.",
    confluence: "How many independent levels (swings, order blocks, liquidity sweeps) line up inside the zone. More agreement means a sturdier zone.",
  } satisfies Record<Term | "label", string | ((term: string) => string)>,
};

export type Dict = typeof en;

/** Calendar events by their English name. */
const EVENT_MN: Record<string, string> = {
  "US nonfarm payrolls": "АНУ-ын хөдөө аж ахуйн бус ажлын байр (NFP)",
  "Fed rate decision": "ХНС-ийн бодлогын хүүгийн шийдвэр",
  "US CPI inflation": "АНУ-ын инфляцийн тайлан (CPI)",
};
const eventName = {
  en: (name: string) => name,
  mn: (name: string) => EVENT_MN[name] ?? name,
};

const WEEKDAY = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  mn: ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"].map((d) => `${d} гарагийн`),
};

/** "Fri 13:30 UTC" / "Баасан гарагийн 13:30 UTC" */
function eventWhen(iso: string, lang: Lang = "en") {
  const d = new Date(iso);
  return `${WEEKDAY[lang][d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC (${mnTime(d.getTime())} МН)`;
}

/** Engine level names ("7-day low", "Nov 3 daily swing high") in Mongolian; dates stay as sent. */
const levelLabelMn = (label: string) =>
  label
    .replace("7-day low", "7 хоногийн доод цэг")
    .replace("7-day high", "7 хоногийн дээд цэг")
    .replace("daily swing low", "өдрийн свинг доод цэг")
    .replace("daily swing high", "өдрийн свинг дээд цэг")
    .replace("swing low", "свинг доод цэг")
    .replace("swing high", "свинг дээд цэг");

const FACTOR_MN: Record<string, string> = {
  "Odds of being stopped out": "Алдагдал зогсоох түвшинд хүрэх магадлал",
  "Thin payoff (target 1 under 2:1)": "Бага өгөөж (ашиг авах 1 нь 2:1-ээс доош)",
  "Stop distance vs. daily range": "Алдагдал зогсоох зай ба өдрийн хэлбэлзэл",
  "Scheduled event before resolution": "Арилжаа хаагдахаас өмнөх товлосон мэдээ",
};

const SECTION_MN: Record<string, string> = {
  "What points up": "Өсөлтийг юу дэмжиж байна",
  "What points down": "Уналтыг юу дэмжиж байна",
  "Levels to watch": "Ажиглах түвшнүүд",
  "The case for buying": "Авах үндэслэл",
  "The case for selling": "Зарах үндэслэл",
  "What argues against it": "Эсрэг талын нотолгоо",
  "Why these levels": "Яагаад эдгээр түвшин",
};

const COMPONENT_MN: Record<string, string> = {
  "Daily trend": "Өдрийн тренд",
  "Hourly trend": "Цагийн тренд",
  "Dollar index": "Долларын индекс",
  "10-year yield": "10 жилийн өгөөж",
};

const RISK_MN: Record<RiskLevel, string> = { low: "Бага", medium: "Дунд", high: "Өндөр", extreme: "Маш өндөр" };

const mn: Dict = {
  langName: "Монгол",
  language: "Хэл",
  eventName: (name: string) => eventName.mn(name),

  account: {
    signIn: "Нэвтрэх",
    signOut: "Гарах",
  },

  ticker: {
    broker: (symbol) => `${symbol} · MT5`,
    bid: "Bid",
    ask: "Ask",
    spread: "Спред",
    feed: {
      liveMt5: "Брокероос шууд (MT5)",
      live: "Finnhub-аас шууд (нөөц урсгал)",
      marketClosed: "Зах зээл хаалттай",
      waiting: "Холбогдсон, арилжаа хүлээж байна",
      connecting: "Finnhub-т холбогдож байна…",
      reconnecting: "Холболт тасарлаа, дахин холбогдож байна…",
      noKey: "Finnhub API түлхүүр алга",
    },
    feedError: (message?: string) => `Finnhub: ${message ?? "урсгалын алдаа"}`,
    futuresClose: ", GC=F фьючерсийн сүүлийн хаалтын үнийг харуулж байна",
    changeUnavailable: "24 цагийн өөрчлөлт алга",
    changeNeedsHistory: "24 цагийн өөрчлөлтийг тооцоход графикийн түүх хэрэгтэй",
    over24h: "24 цагт",
    range24h: "24 цагийн хүрээ",
    eventIn: (duration: string) => `${duration} дараа`,
    released: "гарсан",
    typicalMove: (move: string) => `Ердийн хөдөлгөөн ${move}`,
    duration: { d: " хоног", h: " цаг", m: " мин", s: " сек" },
    trend: {
      up: "Өсөх тренд",
      down: "Буурах тренд",
      recovering: "Сэргэж байна",
      "pulling-back": "Ухарч байна",
      unclear: "Тренд тодорхойгүй",
    },
    trendSummary: (range, ema) =>
      `${range.from === "low" ? `7 хоногийн доод цэгээс ${range.pct.toFixed(1)}% дээш` : `7 хоногийн дээд цэгээс ${range.pct.toFixed(1)}% доош`}${
        ema
          ? `, 50 хоногийн EMA${ema.level !== undefined ? ` (${L(ema.level)})` : ""}-аас ${ema.side === "above" ? "дээгүүр" : "доогуур"}`
          : ""
      }`,
  },

  rec: {
    strong_sell: "Хүчтэй зарах",
    sell: "Зарах",
    hold: "Хүлээх",
    buy: "Авах",
    strong_buy: "Хүчтэй авах",
  },

  verdict: {
    title: "Шийдвэр",
    updated: (time: string) => `Шинэчилсэн ${time}`,
    timeframe: (mode: TradingMode, tf: string, holdHours?: number) =>
      `${MODE_NAME.mn[mode]} (${tf})${holdHours !== undefined ? `, ${holdText(holdHours, { m: " минутад", h: " цагт", d: " хоногт" })} шийдэгдэнэ` : ""}`,
    conviction: "Итгэл үнэмшил",
    scaleLabel: "Зөвлөмжийн шатлал",
    headline: (stage, rec, long) => {
      if (stage === "split") return "Хүлээх: нотолгоо хоёр тийш хуваагдсан";
      if (stage === "at-zone") return `${long ? "Авах" : "Зарах"}: үнэ орох бүсэд байна`;
      if (stage === "wait-zone") return long ? "Одоо биш, үнэ буцаж унахад ав" : "Одоо биш, үнэ буцаж өсөхөд зар";
      return {
        strong_buy: "Хүчтэй авах: нотолгоо бүгд өсөх чиглэлд",
        buy: "Авах: нотолгоо өсөх тал руу хазайж байна",
        hold: "Хүлээх: нотолгоо хоёр тийш хуваагдсан",
        sell: "Зарах: нотолгоо буурах тал руу хазайж байна",
        strong_sell: "Хүчтэй зарах: нотолгоо бүгд буурах чиглэлд",
      }[rec];
    },
    point: (p) => {
      switch (p.kind) {
        case "no-trade-band":
          return `Оноо ${fmtSigned(p.score)} нь ±${p.band.toFixed(2)} арилжаагүй бүсэд байгаа тул аль ч тал давуу биш.`;
        case "inputs-agree":
          return `Оноо ${fmtSigned(p.score)}: ${p.total} шууд үзүүлэлтээс ${p.agree} нь ${p.direction === "long" ? "өсөх" : "буурах"} чиглэлтэй.`;
        case "watch":
          return `${L(p.low)}–${L(p.high)} бүсээс ${p.direction === "long" ? "авах" : "зарах"} боломжийг ажиглана.`;
        case "stop":
          return `Алдагдал зогсоох ${L(p.price)}: одоогийн үнээс ${usd(p.distance)} зайтай.`;
        case "target":
          return `Ашиг авах 1 ${L(p.price)}: ${usd(p.distance)} зайтай (ашиг/эрсдэл ${ratio(p.rr)}).`;
        case "to-zone":
          return `Үнэ орох бүсээс ${usd(p.distance)}-оор ${p.direction === "long" ? "дээгүүр" : "доогуур"} байна.`;
        case "trade-now":
          return `Одоо орвол ${usd(p.reward)} ашгийн төлөө ${usd(p.risk)} эрсдэнэ (${ratio(p.rr)}).`;
        case "wait-zone":
          return `Бүсийг хүлээвэл харьцаа ${ratio(p.rr)} болж сайжирна.`;
        case "event":
          return p.released
            ? `${eventName.mn(p.name)} саяхан гарсан: ${p.move} хэлбэлзэл хүлээгдэнэ.`
            : `${eventName.mn(p.name)} ${eventWhen(p.time, "mn")}-д гарна. Энэ нь арилжааны хугацаанд багтах бөгөөд алтыг ${p.move} хөдөлгөж болзошгүй.`;
        case "sign-in":
          return p.hold
            ? "Хоёр талд ажиглаж буй түвшнийг харахын тулд нэвтэрнэ үү."
            : "Орох бүс, алдагдал зогсоох, ашиг авах түвшнийг харахын тулд нэвтэрнэ үү.";
      }
    },
    status: {
      watching: () => "Арилжаагүй: хоёр талыг ажиглаж байна",
      waiting: (long: boolean) => (long ? "Үнэ бүс рүү буцаж унахыг хүлээж байна" : "Үнэ бүс рүү буцаж өсөхийг хүлээж байна"),
      "in-zone": () => "Үнэ орох бүсэд байна. Боломж идэвхтэй",
      "past-zone": () => "Бүсийг давж, алдагдал зогсоох түвшинд ойртсон",
      invalidated: () => "Алдагдал зогсоох түвшинд хүрсэн. Энэ боломж цуцлагдлаа",
      "target-hit": () => "Оролгүйгээр ашиг авах 1-д хүрсэн. Боломж дууслаа",
    },
    toGo: "үлдсэн",
    levelsCaption: "Арилжааны төлөвлөгөөний түвшнүүд ба зах зээлийн үнээс зай",
    level: "Түвшин",
    price: "Үнэ",
    fromMarket: "Зах зээлээс",
    market: "Зах зээл",
    live: "Шууд",
    takeProfit1: "Ашиг авах 1",
    takeProfit2: "Ашиг авах 2",
    entryZone: "Орох бүс",
    stopLoss: "Алдагдал зогсоох",
    recalc: "Түвшнүүд цаг тутмын лаа хаагдах бүрт дахин тооцоологдоно.",
    futuresNote: " Анхны шууд арилжаа ирэх хүртэл GC=F фьючерсийн үнээр харуулна.",
  },

  locked: {
    levels: "Орох бүс, Алдагдал зогсоох, Ашиг авах яг түвшнийг харахын тулд нэвтэрнэ үү",
    scenarios:
      "Одоогийн үнээр авах эсвэл зарах эрсдэлийг (алдагдал зогсоох, зорилтууд, магадлал, уналт) харахын тулд нэвтэрнэ үү",
    createAccount: "Үнэгүй бүртгүүлэх",
    notConfigured: "Нэвтрэх тохиргоо хийгдээгүй байна. Supabase түлхүүрүүдийг дараах файлд нэмнэ үү:",
  },

  scenario: {
    title: "Одоо арилжаанд орвол юу болох вэ?",
    positionSize: "Хэмжээ (Lot)",
    lot: (lots: string) => `${lots} лот`,
    oz: (oz: number) => `${oz} унц`,
    intro: "Хоёр хувилбарыг одоогийн үнээр тооцож, үнэ өөрчлөгдөх бүрт шинэчилнэ.",
    perDollar: (lots: string, perMove: string) => `${lots} лотын үед алтны үнэ $1 хөдлөх бүрт ${perMove} ашиг эсвэл алдагдал.`,
    ifNow: (buy: boolean) => (buy ? "Одоо авбал" : "Одоо зарвал"),
    entryAt: (buy: boolean) => (buy ? "Авах позиц:" : "Зарах позиц:"),
    livePrice: "(одоогийн үнэ)",
    noPosition: "Үнэ энэ арилжааны алдагдал зогсоох эсвэл эхний зорилтыг аль хэдийн давсан тул энд нээх позиц алга.",
    maxProfit: "Хамгийн их ашиг",
    maxProfitNote: (tp2: string, tp1Amount: string) => `Ашиг авах 2 (${tp2})-д хүрвэл. Ашиг авах 1-д ${tp1Amount}.`,
    maxLoss: "Хамгийн их алдагдал",
    maxLossNote: (stop: string) => `Алдагдал зогсоох ${stop}-д хүрвэл.`,
    winProbability: "Амжилтын магадлал",
    winNote: (base: number) => `Эхлээд ашиг авах 1-д хүрэх; давуу талгүй үед ${base}%`,
    rewardToRisk: "Ашиг / эрсдэл",
    rrNote: (rr2: string) => `Ашиг авах 2 хүртэл ${rr2} : 1`,
    expectedValue: "Хүлээгдэж буй үр дүн",
    evNote: "Нэг арилжаанд, эрсдэлийн нэгжээр (R)",
    typicalDrawdown: "Ердийн түр уналт",
    typicalNote: "Ашигтай 4 арилжааны 3 нь эхлээд үүнээс бага унадаг",
    noStopLoss: "Алдагдал зогсоохгүй бол",
    noStopNote: (label: string, level: string) => `Үнэ ${label} (${level}) хүртэл явбал`,
    levelLabel: levelLabelMn,
    scoreBreakdown: "Энэ оноо юунаас бүрдэх вэ",
    factor: (label: string) => FACTOR_MN[label] ?? label,
    compareCaption: "Илүү сайн оролттой харьцуулбал:",
    compareToggle: "Илүү сайн оролттой харьцуулах",
    sidePicker: "Аль арилжааг харуулах",
    betterEntry: (buy: boolean) => (buy ? "Орох бүсэд авах" : "Орох бүсэд зарах"),
    at: "үнэ",
    metric: "Үзүүлэлт",
    now: "Одоо",
    better: "Сайн оролт",
    risk: "Эрсдэл",
    bar: { stop: "Зогсоох", entry: "Орох", tp1: "TP1", tp2: "TP2" },
  },

  risk: {
    level: RISK_MN,
    badge: (level: string) => `${level} эрсдэл`,
    meter: (level: string, score: number) => `${level} эрсдэл, 100-аас ${score}`,
  },

  bias: { bullish: "Өсөх", bearish: "Буурах", neutral: "Саармаг" },

  technical: {
    title: "Техникийн нотолгоо",
    count: (n: number) => `${n} үзүүлэлт`,
    name: {
      d1Trend: "Тренд ба 50 хоногийн EMA",
      h1Trend: "EMA 20 / 50",
      macd: "MACD (12, 26, 9)",
      rsi: "RSI (14)",
      sr: "Дэмжлэг / эсэргүүцэл",
      atr: "ATR (14)",
    },
  },

  macro: {
    title: "Суурь хүчин зүйлс",
    liveCount: (live: number, total: number) => `${live}/${total} шууд`,
    net: { supports: "Нийт: алтыг дэмжинэ", weighs: "Нийт: алтанд дарамттай", balanced: "Нийт: тэнцвэртэй" },
    effect: { supports: "Алтыг дэмжинэ", weighs: "Алтанд дарамт", mixed: "Холимог" },
    impact: { high: "Өндөр нөлөө", medium: "Дунд нөлөө", low: "Бага нөлөө" },
    sourceLive: "Шууд, Yahoo Finance",
    sourceCalendar: "Мэдээний хуанли",
    unavailable: "Мэдээлэл алга",
    name: { dxy: "АНУ-ын долларын индекс", yields: "АНУ-ын 10 жилийн өгөөж", event: "Товлосон мэдээ" },
  },

  reasoning: {
    title: "Яагаад ийм шийдвэр гарав",
    meta: (model: string, used: number, total: number) => `${model}, ${used}/${total} үзүүлэлт шууд`,
    englishNote: "Доорх дэлгэрэнгүй тайлбаруудыг систем англи хэлээр бичдэг.",
    section: (title: string) => SECTION_MN[title] ?? title,
    lockedTitle: "Яагаад эдгээр түвшин",
    lockedBody: "Орох бүс, алдагдал зогсоох, зорилтууд болон тэдгээрийн үндэслэлийг харахын тулд нэвтэрнэ үү.",
    flipTitle: "Энэ шийдвэрийг юу өөрчлөх вэ",
    breakdownTitle: "Оноо хэрхэн бүрдэв",
    breakdown: (score: string, verdict: string, lean: string, strong: string) =>
      `Оноо ${score} = ${verdict}. ±${lean}-с авах эсвэл зарах, ±${strong}-с хүчтэй дохио.`,
    breakdownCaption: "Дохионы үзүүлэлтүүд, жин ба −1 (буурах)-аас +1 (өсөх) хүртэлх оноо",
    component: (label: string) => COMPONENT_MN[label] ?? label,
    macroTag: "макро",
    noData: "Өгөгдөлгүй, тооцоонд ороогүй",
    disclaimer:
      "Шууд өгөгдөл дээр ажилладаг дүрэмд суурилсан систем үүсгэв: алтны үнэ Finnhub (OANDA спот) болон Yahoo Finance (COMEX фьючерс, спот руу шилжүүлсэн), долларын индекс ба 10 жилийн өгөөж Yahoo Finance, мөн нийтлэгдсэн мэдээний хуанли. Магадлалын тохируулга нь дүрэм бөгөөд түүхэн өгөгдөл дээр шалгасан загвар биш. Энд байгаа зүйл хөрөнгө оруулалтын зөвлөгөө биш. Хөшүүрэгтэй алтны арилжаа алдагдал хүлээх өндөр эрсдэлтэй.",
  },

  track: {
    title: "Өмнөх үр дүн",
    count: (n: number) => `${n} дохио бүртгэгдсэн`,
    loading: "Өмнөх үр дүнг ачаалж байна…",
    winRate: "Амжилтын хувь",
    winsLosses: (w: number, l: number) => `${w} ашигтай, ${l} алдагдалтай`,
    noneResolved: "Хаагдсан дохио одоогоор алга",
    avg: "Дундаж үр дүн",
    avgNote: "Хаагдсан арилжаа тутамд, эрсдэлийн нэгжээр (R)",
    open: "Нээлттэй",
    openNote: "Оролт хүлээж буй эсвэл арилжаанд байгаа",
    expired: "Хугацаа дууссан",
    expiredNote: "Биелээгүй, эсвэл 5 хоногоос хэтэрсэн",
    explainer: (basis: string) =>
      `Амжилтын хувьд зөвхөн орох түвшиндээ хүрээд дараа нь ашиг авах 1 (ашигтай) эсвэл алдагдал зогсоох (алдагдалтай)-д хүрсэн дохиог тооцно. Нэг лаа хоёуланд нь хүрвэл алдагдалд тооцно. Үнийг ${basis}-аар бүртгэж үнэлнэ; дохио бүрийг зөвхөн өөрийн эх сурвалжийн үнээр.`,
    basisMt5: (symbol) => `таны брокерийн ${symbol} (MT5)`,
    basisFutures: (ticker) => `${ticker} фьючерс`,
    caption: "Сүүлийн дохионууд ба тэдгээрийн үр дүн",
    recorded: "Бүртгэсэн (UTC)",
    call: "Дохио",
    levels: "Орох / зогсоох / TP1",
    outcomeCol: "Үр дүн",
    result: "Ашиг/алдагдал",
    outcome: {
      pending: "Оролт хүлээж байна",
      active: "Арилжаанд",
      win: "Ашиг авах 1-д хүрсэн",
      loss: "Алдагдал зогсоосон",
      expired: "Хугацаа дууссан",
    },
    signInBefore: "Дохио бүрийн орох, зогсоох, зорилтот үнийг харахын тулд",
    signInAfter: "",
  },

  chart: {
    title: "Үнийн хөдөлгөөн ба арилжааны түвшнүүд",
    timeframe: "Хугацааны хүрээ",
    hovered: "Сонгосон лаа",
    current: "Одоогийн лаа",
    fullscreen: "Графикийг бүтэн дэлгэцээр харах",
    exitFullscreen: "Бүтэн дэлгэцээс гарах",
    fullscreenUnavailable: "Хөтчийн бүтэн дэлгэц боломжгүй. Томруулсан график харуулж байна; Escape дарж буцна уу.",
    historyUnavailable: "Графикийн түүх боломжгүй. Эх сурвалжийн мэдээллийг дээр харуулсан.",
    empty: "Энэ хугацааны хүрээнд лааны мэдээлэл алга.",
    loading: (tf: string) => `${tf} алтны лаа ачаалж байна…`,
    unavailable: (error: string, hasLive: boolean) =>
      `Графикийн түүх ачаалагдсангүй: ${error} ${hasLive ? "Хуудас нээгдсэнээс хойших шууд арилжаагаар үүсгэсэн лааг харуулж байна." : "Шууд арилжаа ирэх тусам лаа үүснэ."}`,
    signInLevels: "Орох үнэ, алдагдал зогсоох, ашиг авах түвшнийг график дээр харахын тулд нэвтэрнэ үү.",
    waitNoLevels: "Зах зээл саармаг үед арилжааны түвшин зурахгүй: зөвхөн идэвхтэй загвар байх үед гарна.",
    sourceMt5: (symbol) => `Брокерийн бодит цагийн үнэ: MetaTrader 5-ын ${symbol}.`,
    source: (name: string, ticker: string, shift: string | null, matched: boolean) =>
      `Нөөц түүх: Yahoo Finance-ийн COMEX ${name} фьючерс (${ticker}), ойролцоогоор 10 минут хоцорсон, ${
        shift === null
          ? "спот үнэд хараахан тааруулаагүй (анхны шууд арилжааг хүлээж байна)."
          : matched
            ? `OANDA спот руу ${shift} шилжүүлсэн (ижил цагийн үнээр хэмжсэн). Одоогийн лаа Finnhub-аас шууд.`
            : `OANDA спот руу ${shift} шилжүүлсэн (түр: Yahoo-ийн үнэ хоцордог тул 10 орчим минутын дотор нарийвчилна).`
      }`,
    legend: {
      entry: "Орох үнэ",
      target: "Ашиг авах",
      stop: "Алдагдал зогсоох",
      up: "Өсөлтийн лаа (хөндий)",
      down: "Уналтын лаа (дүүрэн)",
      fromCalculator: "Шугамууд позицийн тооцоолуураас",
    },
  },

  feed: {
    loadingTitle: "XAU/USD ачаалж байна…",
    loadingBody: "7 хоногийн H1 лааг татаж, шууд үнийн урсгалыг нээж байна.",
    calcTitle: "Дохиог тооцоолж байна…",
    calcBody: "Тренд, моментум, доллар, өгөөжийг үнэлж, орох, зогсоох, зорилтот түвшнийг тооцоолж байна.",
    signalErrorTitle: "Дохиог тооцоолж чадсангүй",
    signalErrorRetry: "2 минут тутам дахин оролдоно. Үргэлжлэн алдаа гарвал Yahoo Finance хүсэлтийг хязгаарлаж байж магадгүй.",
    noPriceTitle: "Үнэ хараахан алга",
    historyFailed: "Графикийн түүх ачаалагдсангүй:",
  },

  mode: {
    label: "Арилжааны горим",
    name: MODE_NAME.mn,
    blurb: {
      scalp: "Хэдэн минутаас 1–2 цаг · M5/M15 түвшин · ойрхон зогсоолт",
      day: "Тухайн өдөртөө хаана · M30/H1, сешн ба өдрийн түвшин",
    },
    tip: {
      scalp: "Скальп: маш богино арилжаа. 5 ба 15 минутын лааны түвшин, бага зогсоолт, 1.5:1-ээс эхлэх зорилт, зөвхөн дараагийн 4 цагийн мэдээ тооцогдоно.",
      day: "Өдрийн арилжаа: тухайн өдөртөө орж гарна. 30 минут ба цагийн лаа, сешн ба өдрийн дээд/доод цэг, 2:1-ээс эхлэх зорилт, 24 цагийн доторх мэдээ.",
    },
    explain: "Бүсийн байршил, зогсоолтын зай болон аль мэдээг тооцохыг өөрчилнө. Авах/Зарах шийдвэр гурвуулаа ижил.",
    updating: "Түвшнийг шинэчилж байна…",
    degraded: (tf: string) => `${tf} түвшин ашиглаж байна: энэ горимын богино хугацааны өгөгдөл одоогоор алга.`,
  },

  zone: {
    title: "Зорилтот орох бүс",
    order: (long: boolean) => (long ? "Энэ бүсэд авах лимит захиалга" : "Энэ бүсэд зарах лимит захиалга"),
    watchOrder: (long: boolean) => (long ? "Авах боломжийг ажиглах бүс" : "Зарах боломжийг ажиглах бүс"),
    locked: "Яг бүсийг харахын тулд нэвтэрнэ үү",
    status: {
      watching: () => "Ажиглаж байна: арилжаа алга",
      waiting: (d: string) => `Хүлээж байна · ${d} зайтай`,
      "in-zone": () => "Үнэ бүсэд байна",
      "past-zone": () => "Бүс эвдэрсэн: хөөж орох хэрэггүй",
      invalidated: () => "Алдагдал зогсоох хүрсэн: цуцлагдсан",
      "target-hit": () => "Эхлээд ашиг авах 1 хүрсэн: дууссан",
    },
    why: "Яагаад энэ бүс",
    agents: { technical: "Техник", fundamental: "Суурь", risk: "Эрсдэл" },
    confluence: "Давхцал",
    source: (s, long) => {
      const when = s.time !== undefined ? ` (${sourceDate(s, "mn-MN")})` : "";
      const side = long ? "доод" : "дээд";
      const tf = s.tf ? `${s.tf} ` : "";
      switch (s.kind) {
        case "swing":
          return `${tf}свинг ${side} цэг${when}`;
        case "order-block":
          return `${tf}${long ? "өсөлтийн" : "уналтын"} ордер блок${when}`;
        case "liquidity-sweep":
          return `${tf}ликвидити свийп${when}`;
        case "ema":
          return s.tf === "D1" ? `${s.period} өдрийн EMA` : `${s.period} үеийн ${s.tf ?? ""} EMA`;
        case "day-level":
          return `${s.day === "previous" ? "Өчигдрийн" : "Өнөөдрийн"} ${side} цэг`;
        case "session-level":
          return `${{ asia: "Ази", london: "Лондон", "new-york": "Нью-Йорк" }[s.session ?? "asia"]} сешний ${side} цэг`;
        case "fallback":
          return "Ойрхон түвшин алга: хүрч болох зайн хагаст";
      }
    },
    sourceHint: {
      swing: "Энэ хугацааны график дээр үнэ саяхан эргэсэн цэг.",
      "order-block": "Хүчтэй хөдөлгөөний өмнөх сүүлийн эсрэг лаа. Үнэ буцаж ирэхэд том захиалгууд ихэвчлэн энд хамгаалдаг.",
      ema: "Хөдлөх дэмжлэг эсвэл эсэргүүцэл болдог хөдөлгөөнт дундаж; 200 өдрийн EMA бол зах зээлийн урт хугацааны шугам.",
      "day-level": "Өдрийн хамгийн дээд эсвэл доод цэг. Өдрийн арилжаачид анхааралтай ажигладаг тул захиалгууд энд бөөгнөрдөг.",
      "session-level": "Ази, Лондон эсвэл Нью-Йорк сешний оргил эсвэл ёроол. Хөрвөх чадвар эдгээрийн орчим цуглардаг.",
      fallback: "Хангалттай ойр түвшин олдсонгүй, тиймээс бүсийг хүрч болох хамгийн хол зайн хагаст тавьсан.",
    },
    stance: { supports: "Макро дэмжиж байна", mixed: "Макро холимог", against: "Макро эсрэг: болгоомжтой" },
    macroIgnored: "Скальпд ашиглахгүй",
    macroIgnoredNote: "Скальп арилжаа өдрийн доллар ба өгөөжийн хөдөлгөөнийг тооцохгүй: хэдэн минутын дотор нөлөө нь бага. Зөвхөн дараагийн 4 цагийн мэдээ чухал.",
    noEvents: (hours: number) => `Дараагийн ${hours} цагт АНУ-ын товлосон мэдээ алга.`,
    fundamental: (p, eventName) => {
      const effect = (e: "tailwind" | "headwind") => (e === "tailwind" ? "энэ арилжаанд түлхэц болно" : "энэ арилжаанд саад болно");
      switch (p.kind) {
        case "event-ahead":
          return `${eventName(p.name)} ${p.hoursAway} цагийн дараа (${shortDate(Date.parse(p.time) / 1000, "mn-MN")} UTC, ${mnTime(Date.parse(p.time))} МН) гарах бөгөөд алтыг ${p.move} хөдөлгөж, ойрын түвшнүүдийг амархан нэвтэлж болно. Бүсийг хүлээвэл огцом хөдөлгөөний яг өмнө орохоос сэргийлнэ.`;
        case "event-released":
          return `${eventName(p.name)} саяхан гарсан: зах зээл шингээх хооронд ${p.move} хэлбэлзэл хүлээгдэнэ.`;
        case "dollar": {
          const span = p.window === "20d" ? "сүүлийн 20 хоногт" : "өнөөдөр";
          return p.effect === "flat"
            ? `Доллар ${span} бараг өөрчлөгдөөгүй (${signed(p.changePct, 2)}%).`
            : `Доллар ${span} ${signed(p.changePct, 2)}%: ${effect(p.effect)}.`;
        }
        case "yields": {
          const span = p.window === "20d" ? "сүүлийн 20 хоногт" : "өнөөдөр";
          return p.effect === "flat"
            ? `10 жилийн өгөөж ${span} бараг өөрчлөгдөөгүй (${signed(p.changeBp, 1)} bp).`
            : `10 жилийн өгөөж ${span} ${signed(p.changeBp, 1)} bp: ${effect(p.effect)}.`;
        }
        case "macro-unavailable":
          return "Макро өгөгдөл алга тул зөвхөн графикт тулгуурласан.";
      }
    },
    risk: {
      fromZone: (rr1: number, rr2: number) => `Бүсээс орвол: ашиг авах 1 хүртэл ${ratio(rr1)}, ашиг авах 2 хүртэл ${ratio(rr2)}.`,
      now: (rr: number | null) =>
        rr === null ? "Одоогийн үнээр орох боломжгүй: үнэ бүсийг давсан." : `Үүний оронд одоогийн үнээр орвол: ${ratio(rr)}.`,
      rule: (min: number) => `Алдагдал зогсоох нь бүсээс цааш, ердийн хэлбэлзлээс гадна байрлана; зорилтууд нь дор хаяж ${min}:1 зайтай дараагийн түвшнүүд.`,
    },
    rationale: (z, eventName) => {
      const count = z.sources.filter((s) => s.kind !== "fallback").length;
      const levels = count === 0 ? "ойрхон хүчтэй түвшин алга" : count === 1 ? "нэг түвшин үүнийг дэмжинэ" : `${count} түвшин энд давхцаж байна`;
      const event = z.fundamental.points.find((p) => p.kind === "event-ahead");
      const eventPart = event && event.kind === "event-ahead" ? ` ${eventName(event.name)} ${event.hoursAway} цагийн дараа гарах нь үнийг энэ бүс рүү түлхэж болзошгүй.` : "";
      const macro =
        z.fundamental.stance === "against"
          ? " Доллар ба өгөөж энэ арилжааны эсрэг байгаа тул зөвхөн бүсэд, бага хэмжээгээр орно уу."
          : z.fundamental.stance === "supports"
            ? " Доллар ба өгөөж энэ чиглэлийг дэмжиж байна."
            : "";
      switch (z.status) {
        case "watching":
          return `Одоогоор арилжаа алга: нотолгоо хуваагдсан. Хэрэв ${z.long ? "худалдан авагчид" : "худалдагчид"} давамгайлбал энэ бүсийг ажиглана: ${levels}.${eventPart}`;
        case "waiting":
          return `Бүсийг хүлээнэ үү: ${levels}.${eventPart}${macro} Тэнд орвол ${ratio(z.rrZone)}${z.rrNow !== null ? `, харин одоогийн үнээр ${ratio(z.rrNow)}` : ""}.`;
        case "in-zone":
          return `Үнэ одоо бүсэд байна: ${levels}.${macro} Энд орвол ойролцоогоор ${ratio(z.rrZone)}.`;
        case "past-zone":
        case "invalidated":
          return "Үнэ бүсийг нэвтэлсэн тул шинэ бүс үүсэх хүртэл энэ боломж хүчингүй. Хөдөлгөөнийг хөөж орох хэрэггүй.";
        case "target-hit":
          return "Үнэ бүс рүү буцалгүйгээр ашиг авах 1-д хүрсэн. Боломж дууссан; дараагийнхыг хүлээнэ үү.";
      }
    },
  },

  sizing: {
    label: "Позицийн хэмжээ",
    balance: "Дансны үлдэгдэл ($)",
    risk: "Нэг арилжааны эрсдэл (%)",
    tip: "Алдагдал зогсоох нь тавьсан үнээрээ биелбэл дансны таны сонгосон хувиас ихгүй алдагдал хүлээхээр лотын хэмжээг тооцно. Үнийн огцом үсрэлт, мэдээний үед алдагдал зогсоох илүү хол биелж болно.",
    hint: (amount: string) => `Нэг арилжаанд ${amount}-г эрсдэлд оруулна`,
    needBalance: "Лотын хэмжээг авахын тулд үлдэгдлээ оруулна уу",
    balanceError: "$1-ээс $1,000,000,000 хүртэлх дүн оруулна уу, жишээ нь 10,000 эсвэл 2500.50",
    riskError: (min: string, max: string) => `${min}–${max}% хооронд оруулна уу`,
    recommended: "Санал болгох хэмжээ",
    minimum: "Хамгийн бага боломжит хэмжээ",
    capped: "100 лотын дээд хязгаарт тогтоосон.",
    lot: (n: string) => `${n} лот`,
    detail: (amount: string, pct: string, balance: string, stop: string) =>
      `Алдагдал зогсоох түвшинд хүрвэл ${amount} алдана (${balance}-ийн ${pct}%) · бүсийн голоос алдагдал зогсоох хүртэл ${stop}`,
    highRisk: (amount: string, pct: string, limit: string) =>
      `Өндөр эрсдэл: хамгийн бага 0.01 лот ч ${amount}-г (үлдэгдлийн ${pct}%) эрсдэлд оруулах бөгөөд энэ нь таны ${limit}%-ийн хязгаараас их.`,
    noSizing: "Лотын хэмжээг авахын тулд дээр дансны үлдэгдлээ оруулна уу.",
    signedOut: "Дансандаа тохирох лотын хэмжээг авахын тулд нэвтэрнэ үү.",
  },

  dataSource: {
    backup:
      "Нөөц өгөгдөл: MT5 гүүрт холбогдож чадахгүй байгаа тул график ба дохио Yahoo-ийн COMEX фьючерсээр, ойролцоогоор 10 минут хоцорч ажиллаж байна. MT5 сэргэх хүртэл загварын анхааруулга түр зогсоно.",
    spread: "Спрэд",
    tickAge: (ms: number) => (ms < 1000 ? `${ms} мс өмнө` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} с өмнө`),
    stale: "үнэ хуучирсан",
    delayedNote: "Хоцролттой фьючерсийн үнэ, бодит spot биш. Спрэд, шууд дохио байхгүй.",
  },

  liveSetups: {
    title: "Шууд дохио · 8 timeframe",
    matrix: "Timeframe-ийн матриц",
    score: "Setup оноо",
    scoreHint: "Нөхцөл бүрийн шалгах жагсаалтын оноо, хожих магадлал биш.",
    locked: "Түгжээтэй",
    lockedHint: "Орох, стоп, зорилт нь триггер лаа хаагдсан үеэс тогтсон, хөдлөхгүй.",
    entry: "Орох үнэ",
    stopLoss: "Стоп",
    takeProfit: "Ашгийн зорилт",
    invalidation: "Хүчингүй болох түвшин",
    invalidationHint: "Энэ түвшнээс цааш хаагдвал дохио дуусна.",
    rr: "R:R",
    mtf: "Дээд графикийн чиглэл",
    aligned: "нийцсэн",
    against: "нийцээгүй",
    adx: "ADX",
    structure: "Бүтэц",
    waiting: "Хүлээх",
    why: "Яагаад хүлээж байна",
    none: "Энэ график дээр түгжигдсэн дохио алга.",
    pick: (tf: string) => `${tf}-г графикт харуулах`,
    types: { "trend-pullback": "Чиглэлийн эргэлт (pullback)", "compression-breakout": "Шахалтаас задрал", "liquidity-sweep": "Ликвидитийн цуглуулалт" },
    trend: { up: "өсөх", down: "буурах", none: "тодорхойгүй" },
    freeLevels: "Орох, стоп, зорилтыг Premium эрхээр харна.",
    backup: "Шууд дохио нь бодит цагийн MT5 өгөгдөл шаардана.",
    untested: "Давуу тал нотлогдоогүй: офлайн туршилт ойролцоогоор тэнцүү байсан, setup-ийн гуравны хоёр орчим нь stop-д хүрсэн. Таамаглал, зөвлөгөө биш; нэг арилжааны эрсдэлийг бага байлга.",
  },
  analysis: {
    title: "Яагаад ийм шийдвэр гэж",
    show: "Шинжилгээ",
    showHint: "Engine-ийн хэмжсэн зүйлсийг график дээр зурах",
    intro: "Зурагдсан бүхэн нь engine-ийн ашигласан хэмжилт. Доорх алхам бүр биелсэн дүрмийн нөхцөл бөгөөд хамтдаа дохиог өгдөг. Үр дүнг таамаглахгүй.",
    steps: {
      bias: "Дээд графикийн чиглэл",
      trigger: "Орох дохио",
      trend: "Энэ графикийн чиг",
      risk: "Stop ба зорилт",
      guards: "Хамгаалалт",
    },
    bias: (htf: string, dir: "BUY" | "SELL", adx: number | null, structure: string) =>
      `${htf} график ${dir === "BUY" ? "өсөх" : "буурах"} чиглэлтэй: 20 EMA нь 50 EMA-аас ${dir === "BUY" ? "дээр" : "доор"}, хаалт 50 EMA-аас ${dir === "BUY" ? "дээр" : "доор"} байна. ADX ${adx === null ? "n/a" : adx.toFixed(0)} нь 20-оос багагүй тул зах зээл тренд хийж байна, хажуугийн савлагаа биш. Swing бүтэц: ${structure}.`,
    structure: { up: "өндөр оргил, өндөр ёроол (HH + HL)", down: "намхан оргил, намхан ёроол (LH + LL)", mixed: "холимог, арилжааны эсрэг биш" },
    pullback: (dir: "BUY" | "SELL", pct: number) =>
      `Сүүлийн ${dir === "BUY" ? "дээш" : "доош"} импульсийн ${pct}% буцсан (30-70% зөвшөөрнө) бөгөөд буцалт 20 EMA-г хүрсэн. Дараа нь дохионы лаа өмнөх лаанын ${dir === "BUY" ? "оргил" : "ёроол"} болон 20 EMA-аас ${dir === "BUY" ? "дээш" : "доош"} хаагдсан.`,
    box: (dir: "BUY" | "SELL", bars: number, atr: number) =>
      `Сүүлийн ${bars} лаа ${atr.toFixed(1)} ATR өндөртэй хайрцагт (дээд тал нь 2.5) байсан. Дохионы лаа хайрцгаас ${dir === "BUY" ? "дээш" : "доош"} хаагдсан.`,
    sweep: (dir: "BUY" | "SELL", level: number, extreme: number) =>
      `${level.toFixed(2)}-ын ${dir === "BUY" ? "доорх" : "дээрх"} stop-ууд ${extreme.toFixed(2)} хүртэл цэвэрлэгдсэн, дараа нь үнэ түүнээс ${dir === "BUY" ? "дээш" : "доош"} буцаж хаагдсан: трендийн чиглэлийн хуурамч эвдрэл.`,
    trend: (tf: string, agrees: boolean) =>
      agrees ? `${tf} графикийн өөрийн EMA-ууд ижил чиглэлтэй. Энэ нь Setup Score-д нэмэгдэнэ, заавал биш.` : `${tf} графикийн өөрийн EMA-ууд ижил чиглэлгүй. Дохио нь дээд графикийн чиглэл ба орох нөхцөл дээр тогтсон.`,
    risk: (buffer: number, risk: number, atrX: number, rr: number) =>
      `Stop нь бүтцээс ${buffer.toFixed(2)} цаана (spread ба нөөц). Эрсдэл ${risk.toFixed(2)}, өөрөөр хэлбэл ${atrX.toFixed(1)} ATR (0.5-4 зөвшөөрнө). Зорилт ${rr.toFixed(2)}R өгнө (дор хаяж 2R шаардлагатай).`,
    guards: "Өндөр нөлөөтэй мэдээний цонх биш, spread нь эрсдэлийн 20% ба 0.5 ATR-ийн дотор, (15m ба түүнээс доош) Азийн нам гүм цаг биш. Үүний аль нэг нь алдагдвал engine хүлээнэ.",
    notUsed: "Энэ engine-д орц болдоггүй тул шалтгаан болгон зураагүй: RSI, MACD, Fibonacci, volume, order flow, sentiment, бусад зах зээл.",
    marks: { trigger: "Дохио", impulse: "Импульс" },
    legend: {
      ema20: "20 EMA",
      ema50: "50 EMA",
      adx: (htf: string) => `${htf} ADX (босго: 20)`,
      leg: "Импульс ба буцалт",
      box: "Шахалтын хайрцаг",
      swept: "Цэвэрлэгдсэн түвшин",
    },
  },
  scan: {
    title: "Арилжаа шинжлэх",
    sub: "Scan Trade Setup",
    intro: "Шууд дүрмүүдийг 8 график дээр нэг удаа ажиллуулж, хамгийн сайн нэг боломжийг сонгоно. Зөвхөн харуулна: захиалга хэзээ ч өгөхгүй.",
    button: "Шинжлэх",
    rescan: "Дахин шинжлэх",
    scanning: "8 графикийг шинжилж байна…",
    status: { ENTER_NOW: "ОДОО ОРОХ", UPCOMING_SETUP: "УДАХГҮЙ ОРОХ", NO_TRADE: "АРИЛЖААГҮЙ" },
    statusHint: {
      ENTER_NOW: "Хаагдсан лаан дээр түгжигдсэн дохио. Түвшнүүд нь дахин хөдлөхгүй.",
      UPCOMING_SETUP: "Триггер хараахан болоогүй. Доорх төлөвлөгөө зөвхөн яг тэр лаа хаагдвал хүчинтэй.",
      NO_TRADE: "Дүрмийн дагуу тохирох боломж алга. Арилжаа хийхгүй байх нь зөв шийдвэр.",
    },
    timeframe: "Timeframe",
    direction: "Чиглэл",
    rule: "Номын setup",
    whenTitle: "Хэзээ орох вэ?",
    when: (w: ScanTrigger) => {
      const at = fmtUtcTime(w.closeBy);
      const p = L(w.price);
      const dir = w.side === "above" ? "дээш" : "доош";
      if (w.kind === "triggered") return `${w.tf} лаа ${at}-д хаагдаж триггер болсон. ${p} орчимд ор: стоп, зорилт түгжээтэй, хөдлөхгүй.`;
      if (w.kind === "sweep-reclaim")
        return `Үнэ ${p}-ээс ${w.side === "above" ? "доош" : "дээш"} гарч, дараа нь ${w.tf} лаа буцаад ${p}-ээс ${dir} хаагдахыг хүлээ (хамгийн эрт: ${at}-ийн хаалт).`;
      return `${w.tf} лаа ${p}-ээс ${dir} хаагдсаны дараа л ор (хамгийн эрт: ${at}-ийн хаалт). ${dir} хаагдахгүй бол арилжаа хийхгүй.`;
    },
    trigger: "Триггер хаалт",
    zone: "Setup бүс",
    projected: "Төсөөлсөн түвшин: триггер лаа хаагдахад л түгжигдэх бөгөөд бага зэрэг өөр байж болно.",
    copy: (label: string) => `${label} хуулах`,
    copied: "Хуулагдлаа",
    copyAll: "MT5-д хуулах",
    copyFailed: "Хуулж чадсангүй: тоог гараар сонгоно уу.",
    reasoning: "Шалтгаан",
    noTrade: {
      chop: "Хажуу тийш / савлагаатай зах: дээд графикууд чиглэлгүй (ADX < 20 эсвэл 20/50 EMA холилдсон).",
      spread: "Спред эрсдэлд хэт өргөн: ликвидити сул байна.",
      news: "Өндөр нөлөөтэй мэдээний цонхонд байна.",
      session: "Азийн нам гүм цаг: богино графикууд арилжаа хийхгүй.",
      data: "MT5 брокерын шууд өгөгдөл алга: хоцролттой фьючерс нөөц өгөгдлөөр арилжаа хайхгүй.",
      "no-zone": "Чиглэл байгаа ч үнэ setup бүсэд хараахан ороогүй.",
      late: "Түгжигдсэн дохио аль хэдийн явсан: одоо орвол 1:2 харьцаа алдагдана.",
      cooldown: "Stop-д хүрсэн setup-ын дараа 4 цагийн амралт: шууд дахин орохгүй.",
    },
    watching: "Ажиглаж буй задралын түвшин",
    watch: (tf: string, edge: "high" | "low", bars: number) => `${tf} ${bars} лааны ${edge === "high" ? "дээд" : "доод"}`,
    perTf: "График бүрээр",
    scannedAt: (iso: string) => `Шинжилсэн: ${fmtUtcTime(iso)}`,
    previewOnChart: "График дээрх тасархай шугамууд нь төсөөлсөн төлөвлөгөө.",
    showOnChart: "Графикт харуулах",
    freeLevels: "Орох, стоп, зорилт, триггер үнийг Premium эрхээр харна.",
    error: "Шинжилгээ амжилтгүй. Нэг минутын дараа дахин оролдоно уу.",
    tooMany: "Нэг минутад хэт олон шинжилгээ: түр хүлээнэ үү.",
    untested: "Давуу тал нотлогдоогүй (офлайн туршилт: ойролцоогоор тэнцүү, setup-ийн гуравны хоёр орчим нь stop-д хүрсэн). Setup оноо нь шалгах жагсаалтын оноо, хожих магадлал биш.",
  },

  styles: {
    label: "Арилжааны хэв маяг",
    all: "Бүгд",
    empty: (style) => `Одоогоор «${style}» загвар алга. Бүх төрлийг харахын тулд «Бүгд»-ийг сонгоно уу.`,
  },

  nav: {
    label: "Хэсгүүд",
    open: "Цэс нээх",
    close: "Цэс хаах",
    title: "Цэс",
    categories: {
      dashboard: "Самбар / График",
      trades: "Одоогийн арилжаа",
      alerts: "Анхааруулга ба Telegram",
      settings: "Тохиргоо / Тооцоолуур",
    },
    links: {
      verdict: "Шийдвэр",
      chart: "График",
      scenarios: "Одоо авбал / зарвал",
      trackRecord: "Өмнөх дохионы үр дүн",
      evidence: "Нотолгоо ба макро",
      active: "Одоогийн арилжаа",
      pending: "Хүлээгдэж буй арилжаа",
      alertSettings: "Анхааруулгын тохиргоо ба Telegram",
      signInAlerts: "Анхааруулга тохируулахын тулд нэвтэрнэ үү",
      tradingSettings: "Арилжааны горим, стратеги, эрсдэл",
      calculator: "Позицийн тооцоолуур",
    },
  },

  calculator: {
    title: "Позицийн хэмжээ ба эрсдэлийн тооцоолуур",
    tip: "Алдагдал зогсоох үнэдээ биелбэл эрсдэлийн дүнгээс ихгүй алдахаар лотын хэмжээг тооцно. Алт: 1.00 лот = 100 унц, үнэ $1 хөдлөхөд 1 лот $100 болно. Лотыг 0.01 алхмаар доош нь бүхэлчилнэ. Үнийн огцом үсрэлт, мэдээний үед алдагдал зогсоох илүү хол биелж болно.",
    source: "Түвшин",
    sourceActive: "Идэвхтэй загвар",
    sourcePending: (tf, side) => `Хүлээгдэж буй · ${tf} ${side}`,
    sourceRunning: (tf, side) => `Идэвхтэй · ${tf} ${side}`,
    sourceCustom: "Гараар",
    riskBy: "Эрсдэл",
    modePercent: "Үлдэгдлийн %",
    modeFixed: "Тогтмол $",
    riskPercent: "Эрсдэл (%)",
    fixedAmount: "Эрсдэлийн дүн ($)",
    fixedError: "$1-ээс багагүй дүн оруулна уу, жишээ нь 100 эсвэл 250.50",
    entry: "Орох үнэ",
    stop: "Алдагдал зогсоох үнэ",
    priceError: "Үнэ оруулна уу, жишээ нь 4,084.25",
    sameLevels: "Алдагдал зогсоох үнэ орох үнээс дор хаяж $0.01 зөрөх ёстой.",
    reset: "Загварын түвшинг сэргээх",
    sideLong: "Авах · алдагдал зогсоох орох үнээс доор",
    sideShort: "Зарах · алдагдал зогсоох орох үнээс дээр",
    stillNeeded: "Дутуу байгаа зүйл:",
    issue: {
      balance: "Дансны үлдэгдлээ оруулна уу (энд эсвэл дээд талын «Позицийн хэмжээ» хэсэгт), эсвэл тогтмол $ дүн сонгоно уу.",
      fixed: "Эрсдэлд оруулах дүнгээ $-аар оруулна уу.",
      entry: "Орох үнээ оруулна уу.",
      stop: "Алдагдал зогсоох үнээ оруулна уу.",
      target: "Энэ арилжааг хадгалахын тулд ашиг авах үнээ оруулна уу.",
    },
    fieldError: (field, error) => `${field}: ${error}`,
    lotSize: "Лотын хэмжээ",
    lotExact: (exact) => `Яг ${exact} лот, 0.01 алхмаар доош бүхэлчилсэн`,
    totalRisk: "Нийт эрсдэл",
    ofBalance: (pct) => `үлдэгдлийн ${pct}%`,
    profit2: "Боломжит ашиг (1:2)",
    slDistance: "Алдагдал зогсоох зай",
    slValue: (usd, pips) => `${usd} · ${pips} пипс`,
    targetsTitle: "Ашиг авах түвшин",
    target: (rr) => `TP 1:${rr}`,
    profit: "Ашиг",
    belowMinimum: (risk, budget) => `Хамгийн бага 0.01 лот ч ${risk}-г эрсдэлд оруулна. Энэ нь таны ${budget}-ийн төсвөөс их.`,
    pipNote: "1 пипс = $0.10 · 1.00 лот = 100 унц ($1 хөдлөлтөд $100)",
    takeProfit: "Ашиг авах үнэ",
    targetError: "Ашиг авах үнэ орох үнээс цааш, алдагдал зогсоохын эсрэг талд байх ёстой.",
    yourTarget: "Таны TP",
    useLive: "Одоогийн шууд үнээр орох",
    liveEntry: "Орох үнэ шууд үнийг дагана",
    needTarget: "Шууд үнээр R:R-ийг дахин шалгахын тулд ашиг авах үнээ оруулна уу.",
    remainingRr: "Үлдсэн R:R",
    late: {
      optimal: { title: "Тохиромжтой", text: "Орох боломжтой хэвээр: үлдсэн ашиг эрсдэлээс дор хаяж 1.5 дахин их." },
      reduced: { title: "Боломж буурсан", text: "Төлөвлөснөөс хойш R:R 1:1.5-аас доош буурсан. Энэ арилжаанаас бага ашиг хүлээгээрэй." },
      "too-late": { title: "Хэтэрхий оройтсон · бүү ор", text: "Орох бүсийг өнгөрсөн: алдагдал зогсоох хүртэлх эрсдэл үлдсэн ашгаас их болсон." },
    },
    pastStop: "Үнэ алдагдал зогсоох түвшнийг аль хэдийн давсан: энэ загвар хүчингүй болсон.",
    pastTarget: "Үнэ ашиг авах түвшинд аль хэдийн хүрсэн: хөдөлгөөн дууссан.",
    cutoff: (price) => `Энэ загварын орох эцсийн үнэ (R:R 1:1): ${price}. Үнэ үүнийг давбал бүү ор.`,
    optimalCutoff: (price, long) => `Тохиромжтой орох үнэ (R:R 1:1.5 ба түүнээс сайн): ${price} ба түүнээс ${long ? "доош" : "дээш"}.`,
  },

  saved: {
    save: "Идэвхтэй арилжаагаар хадгалах (TP/SL анхааруулга)",
    saving: "Хадгалж байна…",
    savedOk: "Идэвхтэй арилжаанд хадгаллаа",
    already: "Аль хэдийн хадгалсан",
    saveFailed: "Арилжааг хадгалж чадсангүй. Дахин оролдоно уу.",
    tooMany: (n) => `Танд хадгалсан ${n} нээлттэй арилжаа байна. Эхлээд нэгийг нь хаана уу.`,
    premium: "TP/SL анхааруулгатай арилжаа хадгалах нь Premium боломж.",
    track: "TP/SL анхааруулгад хадгалах",
    tracked: "Хадгалсан · TP/SL анхааруулга",
    title: "Хадгалсан арилжаа",
    custom: "Гараар оруулсан түвшин",
    savedAt: (time) => `${time}-д хадгалсан`,
    close: "Хаах",
    closeLabel: (side, entry) => `${entry}-с орсон ${side} арилжааг хаах`,
    closeConfirm: "Энэ арилжааг хаасан гэж тэмдэглэх үү? Цаашид анхааруулга ирэхгүй.",
    closeYes: "Тийм, хаах",
    closeNo: "Үлдээх",
    closeFailed: "Хааж чадсангүй. Дахин оролдоно уу.",
    recent: "Саяхан хаагдсан",
    reason: {
      tp: (price) => `TP-д хүрсэн: ${price}`,
      sl: (price) => `SL-д хүрсэн: ${price}`,
      manual: "Та хаасан",
    },
    alertSent: "Telegram анхааруулга илгээсэн",
    alertsOff: "TP/SL анхааруулга Telegram-аар ирнэ: хонхыг асааж, Telegram-аа холбоно уу (графикийн толгой хэсэг).",
    watching: "Арын горимд хянаж байна: үнэ SL эсвэл TP-д хүрэхэд Telegram анхааруулга ирнэ.",
    telegram: {
      hit: (level, price) => `Анхааруулга: XAU/USD таны ${level} түвшинд хүрлээ: ${price}`,
      detail: (side, entry, sl, tp) => `${side} · орох ${entry} · SL ${sl} · TP ${tp}`,
      closed: "Арилжаа таны самбар дээр хаагдсан гэж тэмдэглэгдлээ.",
    },
  },

  gauge: {
    title: "Зах зээлийн чиглэл",
    label: (dir, pct) => (dir === "bullish" ? `Өсөх тал ${pct}%` : dir === "bearish" ? `Буурах тал ${pct}%` : "Саармаг · холимог дохио"),
    sub: (dir) =>
      dir === "neutral"
        ? "Жигнэсэн нотолгоо бараг тэнцүү хуваагдсан."
        : `${dir === "bullish" ? "Өсөх" : "Буурах"} тал руу хазайлтын хүч: 50% = хазайлтгүй, 100% = бүх үзүүлэлт бүрэн нэг талд. Энэ нь оноо бөгөөд үнэ хөдлөх магадлал биш.`,
    tip: "Тогтмол онооны систем: техникийн агент 60 хүртэл оноо (тренд, моментум, ордер блок ба свийп, урт хугацааны EMA), суурь агент 40 хүртэл оноо (доллар ба 10 жилийн өгөөж) өгнө. 48 цагийн дотор АНУ-ын мэдээ гарах бол оноо 30% хүртэл буурна. Хувь нь хазайлтын хүчийг (50 + оноо ÷ 2) харуулах бөгөөд үнэ хөдлөх магадлал биш.",
    technical: (pts, max) => `Техник ${pts} / ${max}`,
    fundamental: (pts, max) => `Суурь ${pts} / ${max}`,
    calendar: (pct, name, hours) =>
      `Мэдээний хасалт −${pct}% (${name}${hours === null ? "" : hours <= 0 ? " саяхан гарсан" : ` ${hours} цагийн дараа`})`,
    beforeDiscount: (pts) => `Мэдээний хасалтын өмнө ${pts} оноо`,
    points: (pts) => `${pts} оноо`,
    scale: { bear: "Буурах тал 100%", neutral: "Саармаг", bull: "Өсөх тал 100%" },
    aria: (label, pts) => `Чиглэлийн оноо: ${label} (±100-аас ${pts} оноо)`,
  },

  techPanel: {
    rowName: {
      d1Trend: "Өдрийн тренд",
      h1Trend: "Цагийн тренд",
      macd: "MACD моментум",
      rsi: "RSI моментум",
      structure: "Ордер блок ба свийп",
      emaLong: "Урт хугацааны EMA",
    },
    noData: "Өгөгдөлгүй",
    details: "Дэлгэрэнгүй (англиар)",
    obBelow: (n) => `Доор H1 ордер блок: ${n}`,
    sweepsBelow: (n) => `Доор ликвидити свийп: ${n}`,
    obAbove: (n) => `Дээр H1 ордер блок: ${n}`,
    sweepsAbove: (n) => `Дээр ликвидити свийп: ${n}`,
    active: "идэвхтэй",
    noStructure: "Үнийн ойролцоо идэвхтэй ордер блок, свийп алга",
    ema: (side, period) => `${period} өдрийн EMA-аас ${side === "above" ? "дээгүүр" : "доогуур"}`,
    structureTip: "Нэг өдрийн хэлбэлзлийн дотор байгаа, эвдэгдээгүй цагийн ордер блок ба ликвидити свийпүүд. Үнээс доор бол уналтыг тогтоох эрэлт (өсөх), дээр бол өсөлтийг хязгаарлах нийлүүлэлт (буурах).",
    emaTip: "Үнийг 100 ба 200 өдрийн хөдөлгөөнт дундажтай харьцуулна: зах зээлийн урт хугацааны чиг хандлагын шугам.",
    atr: (v) => `Өдрийн хэлбэлзэл (ATR): ${v}`,
  },

  macroPanel: {
    effect: { bullish: "Алтанд өсөх нөлөөтэй", bearish: "Алтанд буурах нөлөөтэй", neutral: "Алтанд нөлөөгүй" },
    timeline: "Мэдээний хуваарь · дараагийн 7 хоног",
    empty: "Дараагийн 7 хоногт АНУ-ын товлосон мэдээ алга.",
    in: (d) => `${d} дараа`,
    released: "гарсан",
    discounting: "Одоо оноог бууруулж байна",
    details: "Дэлгэрэнгүй (англиар)",
  },

  admin: {
    navLink: "Админ самбар",
    title: "Админ самбар",
    back: "Хяналтын самбар руу буцах",
    signedInAs: (email: string) => `${email} нэвтэрсэн`,
    checking: "Эрхийг шалгаж байна…",
    notify: {
      title: "Арилжааны мэдэгдлийн тохиргоо",
      refresh: "Дахин шалгах",
      checking: "Шалгаж байна…",
      telegram: "Telegram бот",
      token: "Ботын токен (TELEGRAM_BOT_TOKEN)",
      secret: "Webhook-ийн нууц үг (TELEGRAM_WEBHOOK_SECRET)",
      secretState: {
        ok: "Тохируулсан",
        missing: "Алга: webhook бүх мессежийг татгалзаж байгаа тул бот хариулж чадахгүй",
        short: "24 тэмдэгтээс богино",
        "bad-chars": "Telegram зөвхөн A-Z a-z 0-9 _ - зөвшөөрнө",
      },
      bot: "Бот",
      set: "Тохируулсан",
      missing: "Алга",
      webhook: "Webhook (Telegram-д бүртгэлтэй байгаа)",
      webhookNone: "Тохируулаагүй: Telegram ботын мессежийг хаашаа илгээхээ мэдэхгүй байна.",
      webhookOther: (url: string) => `Өөр газар руу заасан: ${url}`,
      webhookOk: "Энэ сайт руу заасан",
      lastError: (msg: string, at: string) => `Сүүлийн хүргэлтийн алдаа: ${msg} (${at})`,
      pending: (n: number) => `${n} мессеж хүргэгдэхийг хүлээж байна`,
      connect: "Webhook холбох",
      connectHint: "Telegram-д ботын мессежийг нууц үгтэй нь энэ сайт руу илгээхийг заана. Токен болон нууц үг шаардлагатай.",
      connectOk: "Webhook холбогдлоо. Шалгахын тулд бот руу /start илгээнэ үү.",
      connectFailed: (e: string) => `Telegram татгалзсан: ${e}`,
      firebase: "Firebase push",
      web: "Вэб тохиргоо (хуудсанд суурилагдсан)",
      webOk: "Энэ хувилбарт бүгд тохируулагдсан",
      webMissing: (names: string) => `Энэ хувилбарт алга: ${names}`,
      server: "Серверийн түлхүүр (FIREBASE_SERVICE_ACCOUNT)",
      serverState: {
        ok: "Google хүлээн зөвшөөрсөн",
        missing: "Алга",
        "not-json": "Зөв JSON биш (эсвэл JSON файлын base64 биш)",
        incomplete: "JSON-д project_id, client_email эсвэл private_key алга",
        rejected: "Google татгалзсан",
      },
      project: (p: string) => `${p} төсөл`,
      projectMismatch: (web: string, server: string) =>
        `Вэб тохиргоо "${web}" төслийнх, серверийн түлхүүр "${server}" төслийнх байна: хоёулаа нэг Firebase төслөөс байх ёстой.`,
      redeploy: "Хувьсагч өөрчилсөн үү? Дахин deploy хийсний дараа хүчинтэй болно: Vercel → Deployments → ⋯ → Redeploy.",
      failed: "Тохиргооны шалгалтыг ачаалж чадсангүй.",
    },
    summary: {
      total: "Хэрэглэгч",
      premium: "Премиум",
      free: "Үнэгүй",
      onPage: "энэ хуудсанд",
      registered: (n: number) => `Нийт ${n} бүртгэлтэй`,
    },
    users: {
      title: "Хэрэглэгчийн удирдлага",
      caption: "Бүртгэлтэй хэрэглэгчид, тэдний төлөв ба үйлдлүүд",
      search: "Имэйлээр хайх",
      searchLabel: "Хэрэглэгчийг имэйлээр хайх",
      columns: {
        email: "Имэйл",
        registered: "Бүртгүүлсэн огноо (UTC)",
        status: "Төлөв",
        confirmed: "Баталгаажсан",
        lastSignIn: "Сүүлд нэвтэрсэн (UTC)",
        actions: "Үйлдэл",
      },
      never: "Нэвтрээгүй",
      confirmedYes: "Имэйл баталгаажсан",
      confirmedNo: "Имэйл баталгаажаагүй",
      adminBadge: "Админ",
      free: "Үнэгүй",
      premium: "Премиум",
      empty: "Бүртгэлтэй хэрэглэгч одоогоор алга.",
      noMatch: (q: string) => `Энэ хуудсанд “${q}”-д тохирох хэрэглэгч алга.`,
      loadError: "Хэрэглэгчдийг ачаалж чадсангүй.",
      retry: "Дахин оролдох",
      prev: "Өмнөх",
      next: "Дараах",
      page: (n: number) => `${n}-р хуудас`,
      planSet: (when: string, by: string | null) => `${when}${by ? `, ${by}` : ""} тохируулсан`,
    },
    actions: {
      grant: "Премиум олгох",
      revoke: "Премиум цуцлах",
      confirmGrant: (email: string) => `${email}-д Премиум олгох уу?`,
      confirmRevoke: (email: string) => `${email}-ийн Премиумыг цуцлах уу?`,
      confirmNote: "Өөрчлөлт тухайн хэрэглэгчийн дараагийн нэвтрэлт эсвэл токен шинэчлэлтээр (нэг цагийн дотор) хэрэгжинэ.",
      confirm: "Батлах",
      cancel: "Болих",
      working: "Хадгалж байна…",
      granted: (email: string) => `${email} одоо Премиум боллоо.`,
      revoked: (email: string) => `${email} Үнэгүй төлөвт буцлаа.`,
      failed: (msg: string) => `Төлөвийг өөрчилж чадсангүй: ${msg}`,
    },
  },

  decision: {
    wait: "Саармаг (Хүлээх)",
    side: (long: boolean) => (long ? "Авах" : "Зарах"),
    waitHeadline: "Зах зээл хэлбэлзэлтэй эсвэл саармаг: арилжаа хийхгүй",
    waitBody:
      "Одоогоор аль ч хугацааны хүрээнд хангалттай хүчтэй чиг хандлага ба шаардлага хангасан загвар алга. Хөрөнгөө хамгаална уу: загвар гарч иртэл орох үнэ, алдагдал зогсоох, ашиг авах түвшин харуулахгүй.",
    gatesTitle: "Юуг шалгасан бэ",
    gateChart: (tf: string, dirTf: string) => `${tf} график · чиг хандлага ${dirTf}-ээс`,
    gateTrend: { up: "Өсөх хандлага", down: "Буурах хандлага", none: "Хандлагагүй" } as Record<"up" | "down" | "none", string>,
    gateAdx: (adx: string, rising: boolean) => `ADX ${adx}, ${rising ? "өсөж байна" : "өсөхгүй байна"}`,
    gateTradeAdx: (adx: string) => `графикийн ADX ${adx}`,
    noData: "Өгөгдөлгүй",
    rule: "Арилжаанд: дээд графикийн ADX 25-аас дээш ба өсөж буй, хаалт нь 20 EMA-ийн арилжааны талд; тухайн графикийн ADX 22-оос дээш; 20 EMA-аас 2 ATR дотор хаагдсан Murphy, Lien номын загвар; спрэд эрсдэлийн 15%-иас ихгүй; спрэдийг тооцоод ашиг нь эрсдэлээс дор хаяж 2 дахин их байх шаардлагатай. Скальп ба өдрийн графикт CPI, FOMC, ажлын байрны тайлангаас 30 минутын өмнөөс 15 минутын дараа хүртэл, 1m, 5m, 15m графикт 00:00-07:00 UTC-д загвар идэвхжихгүй.",
    setupTitle: "Идэвхтэй загвар",
    pattern: {
      flag: (long: boolean) => (long ? "Өсөх тугны цөмрөлт" : "Буурах тугны цөмрөлт"),
      "false-breakout": (long: boolean) => (long ? "Хуурамч цөмрөлтийн шүүлтүүр (20 лааны оргил)" : "Хуурамч цөмрөлтийн шүүлтүүр (20 лааны ёроол)"),
      "perfect-order": (long: boolean) => (long ? "Төгс дараалал (өсөх)" : "Төгс дараалал (буурах)"),
      "spike-high1": (long: boolean) => (long ? "Цөмрөлтийн огцом өсөлт, анхны буцалт (High 1)" : "Цөмрөлтийн огцом уналт, анхны буцалт (Low 1)"),
      "high2-ema": (long: boolean) => (long ? "20 EMA руу High 2 буцалт" : "20 EMA руу Low 2 буцалт"),
      "range-bounce": (long: boolean) => (long ? "Хүрээний дэмжлэгээс ойх" : "Хүрээний эсэргүүцлээс буцах"),
    } satisfies Record<SetupPattern, (long: boolean) => string>,
    source: {
      flag: "Murphy",
      "false-breakout": "Kathy Lien",
      "perfect-order": "Kathy Lien",
      "spike-high1": "Al Brooks",
      "high2-ema": "Al Brooks",
      "range-bounce": "Murphy · Lien",
    } satisfies Record<SetupPattern, string>,
    triggered: (tf: string, dirTf: string, time: string) => `${tf} график, чиг хандлагыг ${dirTf} баталсан · ${time}-д идэвхжсэн`,
    entry: "Орох үнэ",
    stopLoss: "Алдагдал зогсоох",
    takeProfit: "Ашиг авах",
    rr: "Ашиг : Эрсдэл",
    lots: (lots: string) => `Таны эрсдэлд ${lots} лот`,
    lock: "Set & Forget: Дохио идэвхжсэн тул SL эсвэл TP хүртэл өөрчлөлт хийхгүй хүлээнэ үү.",
    signIn: "Загварын орох үнэ, алдагдал зогсоох, ашиг авахыг харахын тулд нэвтэрнэ үү.",
  },

  strategy: {
    label: "Стратеги",
    explain:
      "Хатуу чиг хандлага нь зөвхөн батлагдсан чиг хандлагатай үед номуудын загвараар (Murphy-ийн туг, Lien-ий хуурамч цөмрөлт ба төгс дараалал) арилжаална: цөөн загвар, хамгийн сонгомол. Идэвхтэй / Хүрээ нь хажуу тийш хөдөлж буй зах зээлд ч арилжаална: ADX 20-оос доош үед шалгагдсан дэмжлэг эсвэл эсэргүүцлээс ойлт, итгэлийн шалгуур 60 ба түүнээс дээш оноо авбал. Илүү олон загвар, бага сонгомол. Мэдэгдэл зөвхөн Хатуу чиг хандлагын загварт илгээгдэнэ; Идэвхтэй / Хүрээний загвар зөвхөн шинжилгээнд харагдах бөгөөд мэдэгдэл илгээгдэхгүй.",
    name: { multi: "Олон стратеги", trend: "Хатуу чиг хандлага", range: "Идэвхтэй / Хүрээ" },
    tip: {
      multi: "Горимд суурилсан: тренд, хүрээ, цөмрөлт, эргэлтийн стратеги; нэг шийдвэр, ХУДАЛДАН АВАХ, ЗАРАХ зөрчилдвөл хүлээнэ.",
      trend: "Зөвхөн батлагдсан чиг хандлагатай үед (дээд графикийн ADX 25-аас дээш, өсөж буй; графикийн ADX 22-оос дээш).",
      range: "Хажуу тийш зах зээл: ADX 20-оос доош үед дэмжлэг, эсэргүүцлээс ойлт.",
    },
    primaryTag: "Үндсэн",
    multiNote: (primary: boolean) =>
      primary
        ? "Үндсэн хөдөлгүүр: түүний шийдвэр нь гол ХУДАЛДАН АВАХ / ЗАРАХ / ХҮЛЭЭХ болон Telegram арилжааны дохио юм."
        : "Үндсэн хөдөлгүүр биш: MT5 өгөгдөл дээрх түүвэрээс гадуурх шалгалтыг давж чадаагүй. Дагаж, бодит хугацаанд турших боломжтой байлгахаар харуулж байна; Telegram үндсэн хөдөлгүүрийг дагана.",
    rangeNote: "Хүрээний горим: хажуу тийш зах зээлд илүү олон загвар, Хатуу чиг хандлагаас бага сонгомол. Итгэлийн оноо бол шалгуурын оноо, ялах магадлал биш. Хүрээний загварт ч мэдэгдэл илгээгдэнэ, итгэлийн оноотой нь.",
  },

  range: {
    waitHeadline: "Одоогоор хүрээний ойлт алга",
    waitBody: "Аль ч графикт цэвэр хажуу тийш хүрээ үүсэж, лааны хаалтаар дэмжлэг эсвэл эсэргүүцлээс буцсан зүйл алга. Ийм загвар гарах хүртэл орох үнэ, алдагдал зогсоох, ашиг авах түвшин харуулахгүй.",
    gateRange: (support: string, resistance: string, ts: number, tr: number) => `Хүрээ ${support} – ${resistance} · дэмжлэг ${ts}×, эсэргүүцэл ${tr}× шалгагдсан`,
    gateRangeHidden: (ts: number, tr: number) => `Хүрээ илэрсэн · дэмжлэг ${ts}×, эсэргүүцэл ${tr}× шалгагдсан`,
    gateNoRange: "Цэвэр хүрээ алга",
    gateAdx: (adx: string) => `графикийн ADX ${adx}`,
    rule:
      "Хүрээний арилжаанд: графикийн ADX 20-оос доош, дор хаяж хоёр удаа шалгагдсан дэмжлэг эсвэл эсэргүүцэл, лааны хаалтаар тэнд буцалт, спрэдийн дараа ашиг эрсдэлийн 2 дахин, итгэлийн оноо 60 ба түүнээс дээш, дээд графикт эсрэг чиглэлийн батлагдсан чиг хандлага байхгүй байх шаардлагатай.",
    confidence: "Итгэл",
    confidenceTip: "Шалгуурын оноо: нөхцөл бүрт тогтмол оноо. Энэ нь хэмжсэн ялах магадлал биш.",
    part: {
      touches: (v: string) => `Түвшин ${v}× шалгагдсан`,
      adx: (v: string) => `ADX ${v} (тайван зах зээл)`,
      rejection: (v: string) => `Лаа өөрийн хүрээний ${v}%-д хаагдсан (буцалт)`,
      room: (v: string) => `Ашиг эрсдэлийн ${v}×`,
      rsi: (v: string) => `Түвшин дээрх RSI ${v}`,
      width: (v: string) => `Хүрээний өргөн ${v} ATR`,
    },
    condTouch: (tf: string, price: string, long: boolean) =>
      long ? `${tf} лаа ${price} буюу түүнээс доош унах (дэмжлэгийг шалгах)` : `${tf} лаа ${price} буюу түүнээс дээш өгсөх (эсэргүүцлийг шалгах)`,
    condClose: (from: string, to: string, long: boolean) =>
      long ? `…тэгээд ${from}–${to} хооронд, лааны дээд хагаст буцаж хаагдах` : `…тэгээд ${from}–${to} хооронд, лааны доод хагаст буцаж хаагдах`,
    condAdx: (tf: string, adx: string) => `${tf} графикийн ADX 20-оос доош хэвээр (одоо ${adx})`,
    condDir: (dirTf: string) => `${dirTf} график эсрэг чиглэлд чиг хандлага болохгүй байх`,
    condConfidence: (n: string) => `Итгэл дор хаяж 60 (бүсийн захад ${n})`,
    stopNote: "Алдагдал зогсоох нь лааны доод цэгээс доор байна: илүү гүн унавал хамт доошилно.",
    triggered: (tf: string, dirTf: string, time: string) => `${tf} график хүрээнд, ${dirTf} дээр эсрэг чиг хандлага алга · ${time}-д идэвхжсэн`,
  },

  trades: {
    activeTitle: "Одоогийн арилжаа",
    pendingTitle: "Хүлээгдэж буй арилжаа",
    live: "Шууд",
    long: "Long (Авах)",
    short: "Short (Зарах)",
    signalTrade: "Дохионы арилжаа",
    setupId: "Загварын ID",
    entry: "Орох үнэ",
    current: "Одоогийн үнэ",
    stopLoss: "Алдагдал зогсоох",
    takeProfit: "Ашиг авах",
    floating: "Хөвөгч ашиг/алдагдал",
    perOz: (v: string) => `унц тутамд ${v}`,
    rMultiple: (r: string) => `${r} R`,
    money: (amount: string, lots: string) => `${lots} лот дээр ${amount}`,
    status: { profit: "Ашигтай", loss: "Алдагдалтай", flat: "Орох үнэ дээр" },
    toTarget: (pct: string) => `Ашиг авах хүртэлх замын ${pct}%`,
    toStop: (pct: string) => `Алдагдал зогсоох хүртэлх замын ${pct}%`,
    triggered: (time: string) => `${time}-д идэвхжсэн`,
    activeEmpty: "Нээлттэй арилжаа алга. Хүлээгдэж буй загварын лаа орох бүсэд хаагдмагц арилжаа нээгдэнэ.",
    activeSignIn: "Идэвхтэй арилжааны орох үнэ, алдагдал зогсоох, ашиг авах түвшин болон ашиг/алдагдлыг шууд харахын тулд нэвтэрнэ үү.",
    zone: "Орох бүс",
    zoneOpen: (from: string, long: boolean) => (long ? `${from} буюу түүнээс дээш` : `${from} буюу түүнээс доош`),
    levelsAt: "Бүсийн захад орвол",
    rr: "Ашиг : эрсдэл",
    closesIn: (left: string) => `${left}-ийн дараа хаагдана`,
    conditions: "Идэвхжих нөхцөл",
    condClose: (tf: string, from: string, long: boolean) =>
      long ? `${tf} лаа ${from} буюу түүнээс дээш хаагдах` : `${tf} лаа ${from} буюу түүнээс доош хаагдах`,
    condCap: (to: string, long: boolean) =>
      long
        ? `…гэхдээ ойролцоогоор ${to}-оос дээш биш: түүнээс цааш ашиг эрсдэлийн 2 дахин хүрэхгүй тул загварыг алгасна`
        : `…гэхдээ ойролцоогоор ${to}-оос доош биш: түүнээс цааш ашиг эрсдэлийн 2 дахин хүрэхгүй тул загварыг алгасна`,
    condTime: (time: string) => `Тэр лаа ${time}-д хаагдана; бүсэд хаагдахгүй бол дараагийн лаан дээр дахин шалгана`,
    condTrend: (dirTf: string, up: boolean, adx: string) =>
      `${dirTf} чиг хандлага ${up ? "өсөх" : "буурах"} хэвээр: ADX ${adx}, 25-аас дээш, өсөж буй, хаалт 20 EMA-аас ${up ? "дээш" : "доош"}`,
    condAdx: (tf: string, adx: string) => `${tf} графикийн ADX 22-оос дээш хэвээр (одоо ${adx})`,
    inZone: "Үнэ одоо бүсийн дотор байна",
    away: (d: string) => `бүс хүртэл ${d}`,
    pastZone: (long: boolean) => (long ? "Үнэ бүсээс дээш байна: энд хаагдвал алгасна" : "Үнэ бүсээс доош байна: энд хаагдвал алгасна"),
    pendingEmpty: "Одоогоор лаа хаагдахыг хүлээж буй загвар алга.",
    noTrend: "Энэ горимын аль ч графикт батлагдсан чиг хандлага (дээд графикийн ADX 25-аас дээш, өсөж буй, 20 EMA-ийн зөв талд) алга тул юу ч идэвхжихгүй.",
    noPattern: "Чиг хандлага бий, гэхдээ дараагийн лааны хаалтаар идэвхжих загвар алга.",
    pendingSignIn: "Загвар бүрийн орох бүс, алдагдал зогсоох, ашиг авах түвшинг харахын тулд нэвтэрнэ үү.",
    oneAtATime: "Арилжаа явагдаж байна. Одоо идэвхжсэн загвар анхааруулгатайгаар «Одоогийн арилжаа» хэсэгт шинэ арилжаа болж түүний хажууд гарна.",
  },

  alerts: {
    on: "Мэдэгдэл асаалттай",
    off: "Мэдэгдэл унтраалттай",
    title: "Арилжааны мэдэгдэл",
    open: "Мэдэгдлийн тохиргоо",
    master: "Мэдэгдэл",
    masterHint: "Арилжааны загвар идэвхжихэд мэдэгдэл ирнэ, Gold Desk хаалттай үед ч.",
    device: "Энэ төхөөрөмж",
    deviceOn: "Push мэдэгдэл асаалттай",
    deviceOff: "Бүртгэгдээгүй байна",
    deviceRegister: "Энэ төхөөрөмж дээр асаах",
    deviceBlocked: "Энэ сайтад мэдэгдэл хаагдсан байна. Хөтчийн сайтын тохиргооноос зөвшөөрнө үү.",
    deviceUnsupported: "Энэ хөтөч push мэдэгдэл хүлээж авч чадахгүй (iPhone дээр эхлээд Gold Desk-ийг нүүр дэлгэцэд нэмнэ үү).",
    deviceUnavailable: "Энэ сайт дээр push мэдэгдэл хараахан тохируулагдаагүй байна.",
    telegram: "Telegram",
    telegramConnect: "Telegram холбох",
    telegramWaiting: "Telegram дээр Start дарж, дараа нь энд буцаж ирнэ үү.",
    telegramOpen: "Telegram нээх",
    telegramManual: "Start дарахад холбогдоогүй бол бот руу үүнийг илгээнэ үү:",
    copy: "Хуулах",
    copied: "Хуулсан",
    telegramLinked: (username: string | null) => (username ? `@${username}-ээр холбогдсон` : "Холбогдсон"),
    telegramDisconnect: "Салгах",
    telegramUnavailable: "Сервер дээр Telegram хараахан тохируулагдаагүй байна.",
    failed: "Хадгалж чадсангүй. Дахин оролдоно уу.",
    close: "Хаах",
    premiumTitle: "Премиум боломж",
    premiumHint: "Push мэдэгдэл болон Telegram-аар ирэх арилжааны мэдэгдэл Премиум багцад багтана. Загвар идэвхжмэгц, Gold Desk хаалттай үед ч ирнэ.",
    upgrade: "Премиум руу шилжих",
    upgradeContact: "Премиум руу шилжихийн тулд Gold Desk-ийн админтай холбогдоно уу.",
  },

  telegramBot: {
    linked: "✅ Telegram Gold Desk-тэй холбогдлоо. Хяналтын самбар дээр мэдэгдэл (🔔) асаалттай үед арилжааны загвар идэвхжихэд энд мессеж ирнэ. Салгах бол /stop илгээнэ үү.",
    expired: "Энэ холбоосын хугацаа дууссан эсвэл аль хэдийн ашиглагдсан байна. Gold Desk дээр 🔔 → Telegram холбох-оор шинийг аваарай.",
    howTo: "Gold Desk-ийн арилжааны мэдэгдлийг энд авахын тулд хяналтын самбарыг нээж 🔔 → Telegram холбох дээр дарж, нээгдэх холбоос дээр Start дарна уу. Эсвэл тэнд харагдах /connect тушаалыг илгээнэ үү.",
    help: "Тушаалууд: /status энэ чат холбогдсон эсэхийг харуулна, /stop салгана, /connect <код> холбоно (код Gold Desk-ийн 🔔 → Telegram холбох хэсэгт байна).",
    stopped: "Салгалаа. Энд мэдэгдэл ирэхгүй; Gold Desk-ийн 🔔-оос дахин холбоно уу.",
    notLinked: "Энэ чат Gold Desk бүртгэлтэй холбогдоогүй байна.",
    statusOn: "Холбогдсон. Мэдэгдэл асаалттай.",
    statusOff: "Холбогдсон боловч мэдэгдэл унтраалттай. Gold Desk-ийн 🔔-оор асаана уу.",
    failed: "Одоогоор холбож чадсангүй. Нэг минутын дараа холбоосыг дахин нээнэ үү.",
    premiumRequired: "Арилжааны мэдэгдэл бол Премиум боломж бөгөөд энэ бүртгэл Премиум биш байна. Gold Desk дээр (🔔) Премиум руу шилжээд дахин холбоно уу.",
  },

  advisor: {
    title: "Зөвлөгөө",
    region: "Анхлан суралцагчдад зориулсан зөвлөгөө",
    hold: "Одоогоор зах зээлийн чиглэл тодорхойгүй байна. Арилжаанд орохгүй хүлээж, мөнгөө хамгаалах нь хамгийн зөв сонголт юм.",
    buy: "Систем өсөх хандлагыг харж байна. Хэрэв та 'Авах' үйлдэл хийвэл, гэнэтийн уналтаас сэргийлж брокерын апп дээрээ заавал 'Stop loss' (Алдагдал зогсоох) тохируулаарай.",
    sell: "Систем унах хандлагыг харж байна. Хэрэв та 'Зарах' үйлдэл хийхээр шийдсэн бол, хэмжээгээ (Lot) багаар сонгож, заавал 'Stop loss' тавиарай.",
    rangeBuy: "Үнэ хажуу тийш хүрээний доод хэсгээс ойсон байна. Хүрээний арилжаа чиг хандлагын арилжаанаас бага сонгомол: хэмжээгээ бага байлгаж, заавал 'Stop loss' тавиарай, учир нь хүрээ эвдэрдэг.",
    rangeSell: "Үнэ хажуу тийш хүрээний дээд хэсгээс буцсан байна. Хүрээний арилжаа чиг хандлагын арилжаанаас бага сонгомол: хэмжээгээ бага байлгаж, заавал 'Stop loss' тавиарай, учир нь хүрээ эвдэрдэг.",
  },

  activity: {
    title: "Зах зээлийн идэвх",
    note: "Зах зээл яг одоо юу хийж байгааг 5м, 15м-ийн хаагдсан лаагаар харуулна. Эдгээр нь ажиглалт бөгөөд ХУДАЛДАН АВАХ, ЗАРАХ дохио биш: мэдэгдэл илгээхгүй, шийдвэрийг өөрчлөхгүй.",
    unavailable: "MT5-ийн бодит цагийн өгөгдөл алга: зах зээлийн идэвхийг түр зогсоосон.",
    none: "Сүүлийн хэдэн цагт онцлох идэвх алга.",
    noLive: "Одоогоор бүрэлдэж буй эсвэл баталгаажсан үйл явдал алга.",
    resolved: (n: number) => `Саяхан шийдэгдсэн (${n}): хүчингүй эсвэл хугацаа дууссан`,
    kind: {
      rejection: "Няцаалт",
      "momentum-shift": "Импульсийн өөрчлөлт",
      "range-edge": "Хүрээний ирмэгтэй харьцсан",
    },
    status: { developing: "Бүрэлдэж буй", confirmed: "Баталгаажсан үйл явдал", invalidated: "Хүчингүй", expired: "Хугацаа дууссан" },
    detected: "Илэрсэн",
    detectionPrice: "Үнэ",
    reference: "Лавлах түвшин",
    cancel: "Хүчингүй болох түвшин",
    merged: (n: number) => `+${n} ижил төстэйг нэгтгэсэн`,
    twoWay: "Хоёр талт / савлагаатай",
    twoWayText: (n: number, kinds: string, low: string, high: string) => `Богино хугацаанд эсрэг чиглэлийн ${n} үйл явдал (${kinds}) ${low}–${high} хооронд: зах зээл хоёр тийш хөдөлж байна.`,
    twoWayLocked: (n: number, kinds: string) => `Богино хугацаанд эсрэг чиглэлийн ${n} үйл явдал (${kinds}): зах зээл хоёр тийш хөдөлж байна.`,
    levelsLocked: "Үнийн түвшнүүдийг Premium-д харуулна.",
    statsTitle: "Үйл явдлын төрөл бүр хэр найдвартай байсан бэ",
    statsCols: { event: "Үйл явдал", tf: "График", sample: "Түүвэр", rate: "Эхэлж үргэлжилсэн", baseline: "Санамсаргүй", net: "Зардлын дараах цэвэр", verdict: "Дүгнэлт" },
    tooFew: "Дүгнэхэд хангалтгүй",
    noEdge: "Санамсаргүйгээс ялгагдахгүй",
    above: "Санамсаргүйгээс дээгүүр",
    below: "Санамсаргүйгээс доогуур",
    statsNote:
      "Эхэлж үргэлжилсэн = үнэ эсрэг тийш $5 явахаас өмнө урвалын чиглэлд (свийп хийсэн түвшнээс буцах, тэлэлтийн лааны дагуу, импульсийн дагуу) $5 явсан. Зоос шидэхэд 50%; “санамсаргүйгээс дээгүүр / доогуур” гэж зөвхөн зөрүү статистикийн хувьд тодорхой (ойролцоогоор 95% итгэлтэй) үед бичнэ. Зардлын дараах цэвэр = тэр тэгш хэмтэй $5 шалгалтыг үйл явдал бүрт $0.47 зардлын дараа: хэмжилт, арилжааны стратеги биш.",
  },

  multi: {
    title: "Стратегийн тойм",
    shadow: "Сүүдрийн горим",
    shadowNote:
      "Шинэ таван стратеги зөвхөн үнэлгээнд зориулж энд харагдана: мэдэгдэл илгээхгүй, гол шийдвэрт оролцохгүй. Гол шийдвэр Strict Trend хөдөлгүүрээс гарна.",
    live: "Идэвхтэй",
    liveNote: "Эзэмшигч энэ олон стратегийн шийдвэрийг идэвхтэй гэж тэмдэглэсэн. Дээрх гол шийдвэр Strict Trend хөдөлгүүрээс гарсаар байна; мэдэгдэл зөвхөн мэдэгдэл нь асаалттай стратегиудаас гарна.",
    unavailable: "MT5-ийн бодит цагийн өгөгдөл алга: стратегийн дохио байхгүй (ХҮЛЭЭХ).",
    primaryRegime: "Зах зээлийн горим",
    heldBars: (n: number) => `${n} лаа үргэлжилсэн`,
    volatility: "Хэлбэлзэл",
    volState: { calm: "Тайван", normal: "Хэвийн", elevated: "Өндөрсөж буй", high: "Өндөр" },
    regimeLabel: "Горим",
    regime: { trending: "Трендтэй", ranging: "Хүрээнд", breakout: "Цөмрөлт", reversal: "Эргэлт / шилжилт", "high-volatility": "Өндөр хэлбэлзэлтэй", unclear: "Тодорхойгүй" },
    regimeHint: {
      trending: "Зөвхөн трендийн стратеги болон үргэлжлэлийн сетап.",
      ranging: "Зөвхөн дундаж руу буцах болон хүрээний ирмэгийн свийп.",
      breakout: "Цөмрөлт, хэлбэлзлийн тэлэлт болон үргэлжлэлийн загвар, цөмрөлтийн чиглэлд.",
      reversal: "Трендийн бүтэц эвдэрсэн: зөвхөн шинэ чиглэлийн свийп, гэп, тэлэлт.",
      "high-volatility": "Спред, эрсдэл, лааны илүү хатуу шүүлтүүр; эвдрэл хөөхгүй.",
      unclear: "Тохирох стратеги алга: хүлээх.",
    },
    timeframe: "Цагийн хүрээ",
    triggered: "Үүссэн",
    why: "Шалтгаан",
    verdictTitle: "Олон стратегийн шийдвэр",
    verdict: { BUY: "Авах", SELL: "Зарах", WAIT: "Хүлээх" },
    signal: "Дохио гаргасан",
    supporting: "Дэмжих баталгаа",
    conflict: "Зөрчил",
    rejected: (n: number) => `Татгалзсан сетап (${n})`,
    rejectedNone: "Татгалзсан сетап алга.",
    modules: "Стратегийн модулиуд",
    moduleState: { active: "Идэвхтэй", inactive: "Идэвхгүй", disabled: "Унтраасан" },
    alertsOn: "мэдэгдэл асаалттай",
    alertsOff: "мэдэгдэл унтраалттай",
    zones: "Модулиудын ажиглаж буй түвшин",
    zoneKind: { fvg: "Шударга үнийн цоорхой", liquidity: "Ликвидитийн түвшин", "asian-range": "Азийн сешний хүрээ", range: "Хүрээний хил", compression: "Хэлбэлзлийн шахалт" },
    noZones: "Одоогоор ажиглах зүйл алга.",
    performance: "Стратегийн үзүүлэлт",
    noPerformance: "Шинэ стратегиудад бодит арилжааны түүх хараахан алга, түүхэн туршилтаар найдвартай давуу тал харагдаагүй. Тэдгээрийг дохио биш, нэмэлт мэдээлэл гэж үзээрэй.",
    engineLabel: "Үндсэн хөдөлгүүр",
    paperBanner:
      "Цаасан / шинжилгээний харагдац: Олон стратегийн хөдөлгүүрийг бодит хугацаанд турших шатанд байгаа бөгөөд энэ нь үндсэн дохио БИШ. Түүний сетапуудад мэдэгдэл илгээхгүй. Үндсэн шийдвэр Хатуу чиг хандлагаас гарна.",
    engineName: { multi: "Олон стратеги", legacy: "Хатуу чиг хандлага" },
    engineNote: {
      multi: "Энэ шийдвэр нь самбарын гол ХУДАЛДАН АВАХ / ЗАРАХ / ХҮЛЭЭХ болон Telegram арилжааны дохио юм.",
      legacy: "Гол шийдвэр Хатуу чиг хандлагын хөдөлгүүрээс гарна. Олон стратегийн хөдөлгүүр түүвэрээс гадуурх шалгалтыг давж чадаагүй; бодит хугацаанд туршихаар энд харуулж байна.",
    },
    confidence: "Горимын итгэл",
    confLevel: { high: "Өндөр", medium: "Дунд", low: "Бага" },
    confReadings: (met: number, total: number) => `${total} үзүүлэлтээс ${met} нь тохирч байна`,
    confNote: "Горимын өөрийн үзүүлэлтүүдийн тоо, магадлал биш.",
    triggeredLine: (tf: string, regime: string, time: string) => `${tf} график · ${regime} зах зээл · ${time}-д үүссэн`,
    tier: (x: string) => `${x} зэрэг`,
    tierNote: "Тодорхой дүрмээс (горимын дагуу, түүний итгэл, давхардаагүй баталгаа, цэвэр ашиг/эрсдэл) гарсан дараалсан зэрэг, магадлал биш.",
    openSignals: "Нээлттэй дохио",
    mgmtPhase: { initial: "анхны зогсоол", breakeven: "алдагдалгүй (цэвэр)", lock: "ашиг түгжсэн", trail: "дагах зогсоол" },
    mgmtStop: (p: string, phase: string) => `Одоогийн зогсоол ${p} (${phase})`,
    mgmtAdvice: "Гарахыг санал болгож байна",
    noOpen: "Хөдөлгүүрт нээлттэй дохио алга.",
    nowR: (r: string) => `одоо ${r}R`,
    maxR: (r: string) => `хамгийн сайн ${r}R`,
    breakEven: "Алдагдалгүй түвшинд хүрсэн: алдагдал зогсоохыг орох үнэ рүү шилжүүлж болно.",
    trail: (p: string) => `Дагах зогсоол ${p}`,
    otherSetups: "Илэрсэн бусад сетап",
    guardTitle: "Эрсдэлийн хамгаалалт",
    guardOk: (todayR: string, streak: number) => `Өнөөдөр хаагдсан дохионоос ${todayR}R · дараалсан ${streak} алдагдал`,
    guardBlocked: "Шинэ дохиог түр зогсоосон",
    waitHeadline: "Одоогоор олон стратегийн дохио алга",
    waitBody: "Одоогийн зах зээлийн горимд тохирох ямар ч стратегид баталгаажсан сетап алга. Ийм сетап гарах хүртэл орох үнэ, алдагдал зогсоох, ашиг авах түвшин харуулахгүй.",
    preSignals: (n: number) => `${n} урьдчилсан дохио бүрэлдэж байна: Стратегийн тоймыг үзнэ үү.`,
    watch: {
      title: "УРЬДЧИЛСАН ДОХИО · ажиглалтын жагсаалт",
      notATrade: "Арилжааны дохио биш. Сетап бүрэлдэж магадгүй: баталгаажих хүртэл юу ч хийх шаардлагагүй. Баталгаажсан сетап тусдаа арилжааны мэдэгдлээр ирнэ.",
      bothSides: "Аль ч чиглэл",
      buySide: "Боломжит ХУДАЛДАН АВАХ",
      sellSide: "Боломжит ЗАРАХ",
      kind: {
        compression: "Хэлбэлзлийн шахалт",
        "range-edge": "Хүрээний ирмэг дээр",
        "repeated-rejection": "Давтагдсан няцаалт",
        divergence: "Импульсийн зөрүү",
        "fvg-pending": "Дүүргэгдээгүй fair value gap",
        "asian-pending": "Азийн хүрээ тогтсон",
        "structure-shift": "Бүтцийн шилжилт",
      },
      since: "Эхэлсэн",
      seen: "Одоогоор ажиглагдсан",
      confirms: "Баталгаажих нөхцөл",
      cancels: "Цуцлагдах нөхцөл",
      status: { early: "Урьдчилсан", confirmed: "Баталгаажсан", invalidated: "Хүчингүй" },
      none: "Одоогоор бүрэлдэж буй сетап алга.",
      locked: "Тус бүрийг юу баталгаажуулах, цуцлахыг Premium-д харуулна.",
    },
    perfTitle: "Стратегийн гүйцэтгэл (бэктест, түүвэрээс гадуур)",
    perfPeriod: (from: string, to: string, source: string) => `${from} → ${to}, ${source}; спред, шимтгэл, гулсалтыг тооцсон, гаралтыг 1 минутын лаагаар. Өнгөрсөн үр дүн ирээдүйг баталгаажуулахгүй.`,
    perfCols: { system: "Систем", trades: "Арилжаа", win: "Ялалт", pf: "PF", exp: "Дундаж R" },
    perfOriginal: "Анхны (Хатуу чиг хандлага)",
    perfMulti: "Олон стратеги (сайжруулсан)",
    perfFailed: "Шалгалтыг давсангүй: анхны хөдөлгүүр үндсэн хэвээр.",
    perfFailedPrimary: "Шалгалтыг давсангүй, гэвч энэ серверт энэ хөдөлгүүрийг үндсэн болгосон (DECISION_ENGINE=multi).",
    perfPassed: "Шалгалтыг давсан.",
    levelsPremium: "Түвшин нь Премиум",
    entry: "Орох",
    stop: "SL",
    target: "TP",
    rr: "R:R",
  },

  tier: {
    free: "Үнэгүй",
    premium: "Премиум",
    upgrade: "Премиум руу шилжих",
    seePlans: "Багцуудыг харах",
    plansLink: "Багцууд",
    lockedLevels: (min: number) =>
      `Шууд орох, алдагдал зогсоох, ашиг авах түвшин нь Премиум. Үнэгүй багцад сетап хаагдсаны дараа эсвэл ${min} минутын дараа түүхэн бүртгэлд нээгдэнэ.`,
    lockedBreakdown: "Цагийн хүрээ тус бүрийн задаргаа (график бүрийн ADX, тренд, хүч) нь Премиум боломж.",
    freeBanner: (min: number) =>
      `Үнэгүй багц: сетап үүссэнийг харна; түвшин нь хаагдсаны дараа эсвэл ${min} минутын дараа нээгдэнэ, бүрэн бүртгэл нээлттэй. Премиум бүх сетапыг шууд, мэдэгдэлтэй авна.`,
    delayedCard: (min: number, time: string) => `Хоцрогдолтой (Үнэгүй) · түвшин хаагдсаны дараа эсвэл ${min} минутад нээгдэнэ (${time} UTC гэхэд)`,
    devPreview: "Хөгжүүлэлтийн түвшин (production-д байхгүй)",
    devAuto: "Бүртгэл",
  },

  verified: {
    title: "Strict Trend-ийн түүхэн бүртгэл",
    badge: "100% Баталгаатай, засваргүй бүртгэл",
    badgeNote:
      "Хөдөлгүүрийн үүсгэсэн Strict Trend сетап бүрийг сервер брокерын өгөгдлөөр бүртгэж, мөн тэр өгөгдлөөр дүгнэнэ. Бүртгэлд зөвхөн нэмэгдэнэ: сетапыг засах, устгах боломжгүй, алдагдал ашигтай адил тоологдоно.",
    since: (date: string) => `${date}-аас хойш бүртгэж байна`,
    loading: "Бүртгэлийг ачаалж байна…",
    totalSetups: "Сетап",
    winRate: "Амжилтын хувь",
    winsLosses: (w: number, l: number) => `${w} ашиг, ${l} алдагдал`,
    noneClosed: "Хаагдсан сетап алга",
    netR: "Цэвэр үр дүн",
    netRNote: "Хаагдсан сетапуудын нийлбэр, R-ээр",
    profitFactor: "Ашгийн коэффициент",
    profitFactorNote: "Олсон R ÷ алдсан R",
    noLossesYet: "Алдагдал хараахан алга",
    open: "Явж буй",
    openNote: "Зогсоох эсвэл зорилтод хүрээгүй",
    statsNote:
      "Бүртгэгдсэн бүх сетапын нийт статистик, бүх багцад ижил. Ашиг нь сетапын ашиг/эрсдэлийн харьцаагаар (спред орсон), алдагдал −1R; хоёуланд нь хүрсэн лаа алдагдлаар тоологдоно. Өнгөрсөн үр дүн ирээдүйг баталгаажуулахгүй.",
    caption: "Бүртгэгдсэн сетапууд, шинэ нь эхэндээ",
    detected: "Илэрсэн (UTC)",
    setup: "Сетап",
    alignment: "Нийцэл",
    levels: "Орох / SL / TP",
    rr: "R:R",
    status: "Төлөв",
    result: "Үр дүн",
    statusName: { open: "Явж буй", delayed: "Хоцрогдолтой (Үнэгүй)", closed: "Хаагдсан" },
    outcome: { OPEN: "Нээлттэй", WIN: "Ашиг", LOSS: "Алдагдал" },
    unlocks: (time: string) => `${time} UTC гэхэд нээгдэнэ`,
    historyNote: (days: number) =>
      `Үнэгүй багц сүүлийн ${days} хоногийн сетапыг тус бүрээр харуулна. Дээрх нийт статистик бүртгэгдсэн бүх сетапыг хамарна.`,
    loadMore: "Өмнөх сетапуудыг ачаалах",
    empty: "Одоогоор сетап бүртгэгдээгүй. Сетапууд үүсэх үедээ брокерын шууд өгөгдлөөс бүртгэгдэнэ.",
    breakdownTitle: "Үүсэх үеийн 8 цагийн хүрээний задаргаа",
    basis: (b: string) => `Үнэ: ${b}`,
    alignedHelp: "Үүсэх үед тэргүүлэх DI болон 20 EMA-ын аль талд байгаа нь сетапын чиглэлтэй нийцсэн графикийн тоо (8-аас).",
  },

  plans: {
    title: "Gold Desk багцууд",
    subtitle: "Хоёр багц, нэг хөдөлгүүр, нэг нээлттэй бүртгэл. Премиум бүх Strict Trend сетапыг үүссэн даруйд нь авна.",
    monthly: "Сар бүр",
    annual: "Жилээр",
    save: (pct: number) => `${pct}% хэмнэнэ`,
    perMonth: "/ сар",
    perYear: "/ жил",
    annualEquivalent: (monthly: string) => `Сард ${monthly}, жилээр төлнө`,
    freeName: "Үнэгүй",
    freeTagline: "Хоцрогдолтой сетапууд ба бүрэн нээлттэй түүхэн бүртгэл.",
    premiumName: "Премиум",
    premiumTagline: "Бүх сетап бодит цагт, Telegram болон push мэдэгдэлтэй.",
    yourPlan: "Таны багц",
    createFree: "Үнэгүй бүртгүүлэх",
    openDashboard: "Самбар руу очих",
    getPremium: "Премиум авах",
    checkoutSoon: "Төлбөр удахгүй нээгдэнэ",
    checkoutSoonNote: "Онлайн төлбөр хараахан холбогдоогүй. Тэр болтол Премиумыг Gold Desk баг идэвхжүүлнэ.",
    compareTitle: "Үнэгүй ба Премиум",
    feature: "Боломж",
    rows: [
      { label: "Дохио хүргэлт", free: "30–60 минут хоцрогдолтой", premium: "Шууд, 0.1с бодит цагт" },
      { label: "Мэдэгдэл (Push / Telegram)", free: "Байхгүй", premium: "Дохио бүрт шууд мэдэгдэл" },
      { label: "SL / TP / R:R түвшин", free: "Дохио хаагдсаны дараа нээгдэнэ", premium: "Нээгдэх үед шууд бэлэн" },
      { label: "Цагийн хүрээний дэлгэрэнгүй", free: "Зөвхөн \"8/8 нийцсэн\" товчоо", premium: "8 цагийн хүрээний бүрэн техник ба макро задаргаа" },
      { label: "Дохионы түүх", free: "Сүүлийн 7 хоног (+ нийт ашиг/алдагдлын статистик)", premium: "Бүрэн түүхэн архив ба аналитик" },
      { label: "Хандах платформ", free: "Веб", premium: "Веб, Telegram бот ба апп" },
    ],
    sameEngine:
      "Хоёр багц нэг хөдөлгүүрийн ижил сетапуудыг харна (Strict Trend-ийн 5 сетап, 8 цагийн хүрээ, ашиг нь эрсдэлээс дор хаяж 2 дахин). Премиум нь юуг биш, хэзээ харахыг өөрчилнө.",
    back: "Самбар руу буцах",
  },

  legal: {
    title: "Эрсдэл ба харьяаллын анхааруулга",
    tool:
      "Gold Desk бол зах зээлийн бүтэц, үнийн хөдөлгөөнийг автоматаар шинжилдэг техник аналитик хэрэгсэл. Энэ нь хувь хүнд зориулсан санхүү, хөрөнгө оруулалтын зөвлөгөө биш бөгөөд аливаа хэрэгслийг авах, зарах санал биш.",
    risk:
      "XAUUSD (алт)-ийн арилжаа, ялангуяа хөшүүрэгтэй үед, их эрсдэлтэй бөгөөд хадгаламжаасаа илүү алдах боломжтой. Энэ бүртгэл зэрэг өнгөрсөн үр дүн ирээдүйн үр дүнг баталгаажуулахгүй.",
    jurisdiction:
      "Арилжаа танд тохирох эсэхийг шийдэх, өөрийн улсын санхүүгийн хууль тогтоомжийг дагаж мөрдөх нь таны үүрэг.",
    short:
      "Gold Desk бол автомат техник аналитик хэрэгсэл, санхүүгийн зөвлөгөө биш. XAUUSD-ийн арилжаа их эрсдэлтэй. Орон нутгийн зохицуулалтыг дагаж мөрдөх нь таны үүрэг.",
    ack: "Gold Desk бол санхүүгийн зөвлөгөө биш, аналитик хэрэгсэл гэдгийг, XAUUSD-ийн арилжаа их эрсдэлтэйг, орон нутгийн зохицуулалтыг дагах нь миний үүрэг гэдгийг ойлгож байна.",
    telegramFooter: "Автомат техник аналитик, санхүүгийн зөвлөгөө биш. XAUUSD-ийн арилжаа их эрсдэлтэй.",
  },

  tip: {
    label: (term: string) => `${term} гэж юу вэ?`,
    conviction: "Чиглэлийн онооны хэмжээ: 100-аас |оноо|. 0 = хазайлтгүй, 100 = бүх үзүүлэлт бүрэн нэг талд.",
    timeframe: "1 цагийн лаан дээр төлөвлөсөн арилжаа бөгөөд ихэвчлэн хэдэн цагаас хэдэн хоног хүртэл барина.",
    stopLoss: "Зах зээл эсрэг хөдөлбөл алдагдлыг хязгаарлахын тулд арилжаа автоматаар хаагдах үнэ.",
    entryZone: "Арилжаанд орох хамгийн тохиромжтой үнийн муж: энд орвол эрсдэлтэй харьцуулахад ашиг хамгийн сайн байна.",
    takeProfit: "Ашгаа баталгаажуулахын тулд арилжаа хаагдах үнэ: эхлээд ашиг авах 1, дараа нь илүү холын ашиг авах 2.",
    ema: "Экспоненциал хөдөлгөөнт дундаж: сүүлийн лаануудын дундаж үнэ (шинэ лаанд илүү жин өгнө), трендийг тодорхойлоход хэрэглэнэ.",
    macd: "Хурдан ба удаан дунджийг харьцуулдаг моментумын үзүүлэлт; дохионы шугамаас дээш байвал моментум өсөх тийш эргэж байна.",
    rsi: "Харьцангуй хүчний индекс (0–100): 70-аас дээш бол хэт өссөн, 30-аас доош бол хэт унасан.",
    atr: "Дундаж бодит хэлбэлзэл: алт өдөрт ихэвчлэн хэр хөдөлдгийг харуулах бөгөөд ердийн хэлбэлзэлд алдагдал зогсоох хүрэхгүй байхаар тооцоход хэрэглэнэ.",
    sr: "Үнэ өмнө нь эргэж байсан сүүлийн доод (дэмжлэг) ба дээд (эсэргүүцэл) цэгүүд.",
    winProbability: "Үнэ алдагдал зогсоох түвшинд хүрэхээс өмнө ашиг авах 1-д хүрэх тооцоолсон магадлал.",
    rewardToRisk: "Эрсдэлд оруулсан доллар тутамд хэдэн доллар олох боломжтойг харуулна.",
    expectedValue: "Энэ арилжааг олон удаа хийвэл нэг арилжаанд ногдох дундаж үр дүн, эрсдэлийн нэгжээр (R).",
    maxProfit: "Сонгосон хэмжээгээр үнэ ашиг авах 2-т хүрвэл олох ашиг.",
    maxLoss: "Сонгосон хэмжээгээр үнэ алдагдал зогсоох түвшинд хүрвэл хүлээх алдагдал.",
    positionSize: "1 лот = 100 унц алт; хэмжээ том байх тусам $1 хөдөлгөөн бүрт ашиг, алдагдал томорно.",
    riskScore: "Энэ арилжаа алдагдалтай байх магадлал ба хэмжээг 0–100 оноогоор нэгтгэсэн үзүүлэлт (доор задлав).",
    confluence: "Бүс дотор хэдэн бие даасан түвшин (свинг, ордер блок, ликвидити свийп) давхцаж байгааг харуулна. Олон давхцал = илүү бат бүс."
  },
};

export const DICTIONARIES: Record<Lang, Dict> = { en, mn };

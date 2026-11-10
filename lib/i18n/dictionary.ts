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
import { fmtLevel, fmtSigned, fmtUsd } from "@/lib/format";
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
type FeedKey = "live" | "marketClosed" | "waiting" | "connecting" | "reconnecting" | "noKey";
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
    : `${shortDate(s.time ?? 0, locale)} UTC`;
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
  en: { scalp: "Scalp", day: "Day trade", swing: "Swing" },
  mn: { scalp: "Скальп", day: "Өдрийн арилжаа", swing: "Свинг" },
};

const en = {
  langName: "English",
  language: "Language",
  /** Calendar event names ("US nonfarm payrolls"). */
  eventName: (name: string) => eventName.en(name),

  account: {
    signIn: "Sign in",
    signOut: "Sign out",
    broker: "Broker",
  },

  ticker: {
    feed: {
      live: "Live from Finnhub",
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
      `Win rate counts only signals that reached their entry and then hit target 1 (win) or the stop (loss). If a candle touches both, it counts as a loss. Prices are recorded and scored on ${basis} futures.`,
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
    loading: (tf: string) => `Loading ${tf} gold candles from Yahoo Finance…`,
    unavailable: (error: string, hasLive: boolean) =>
      `Chart history unavailable: ${error} ${hasLive ? "Showing candles built from live trades since this page opened." : "Candles will build from live trades as they arrive."}`,
    signInLevels: "Sign in to see the entry, stop loss and take profit drawn on the chart.",
    waitNoLevels: "No trade levels while the market is neutral: they're drawn only while a setup is active.",
    source: (name: string, ticker: string, shift: string | null, matched: boolean) =>
      `History: COMEX ${name} futures (${ticker}) from Yahoo Finance, ${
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

  trade: {
    button: (buy: boolean) => `Trade now: ${buy ? "Buy" : "Sell"} XAU/USD`,
    setupNote: "A market order with the setup's fixed stop loss and take profit. It's refused if entering now would give less than 2:1.",
    checking: "Checking the MT5 connection…",
    manualButton: (buy: boolean, lots: string): string => (buy ? `Buy (Авах) · ${lots} lot` : `Sell (Зарах) · ${lots} lot`),
    manualHint: "Manual order at market with this card's stop loss and take profit 1. You'll review it first.",
    manualNote: "Your own trade, not a setup from the engine: a market order with this card's stop loss and take profit 1, so no 2:1 minimum. Check the reward to risk below before you confirm.",
    rr: "Reward : risk",
    pin: "Trade PIN",
    pinHint: "Required by the server for every order (TRADE_PIN). 5 wrong tries lock orders for 15 minutes.",
    toastPlaced: (buy: boolean, lots: string): string => `${buy ? "Buy" : "Sell"} order placed: ${lots} lot`,
    toastRejected: "Order rejected",
    toastUnknown: "Result unknown: check MT5",
    toastFailed: "Order not sent",
    /** Translations of server error codes; null = show the server's (English) message. */
    codes: { DAILY_LOSS_LIMIT: null, TRADING_HALTED: null, TOO_LATE: null, SETUP_CHANGED: null, NO_SIGNAL: null, PRICE_MOVED: null, SEAL_EXPIRED: null } as Record<
      "DAILY_LOSS_LIMIT" | "TRADING_HALTED" | "TOO_LATE" | "SETUP_CHANGED" | "NO_SIGNAL" | "PRICE_MOVED" | "SEAL_EXPIRED",
      string | null
    >,
  },

  mode: {
    label: "Trading mode",
    name: MODE_NAME.en,
    blurb: {
      scalp: "Minutes to an hour or two · M5/M15 levels · tight stops",
      day: "Closed within the day · M30/H1, session and daily levels",
      swing: "Days to weeks · H4/D1 structure and long-term EMAs",
    } satisfies Record<TradingMode, string>,
    tip: {
      scalp: "Scalping: very short trades. Levels from 5- and 15-minute candles, small stops, targets from 1.5:1, and only news in the next 4 hours counts.",
      day: "Day trading: in and out the same day. Levels from 30-minute and hourly candles plus session and daily highs/lows, targets from 2:1, news within 24 hours.",
      swing: "Swing trading: hold for days to weeks. Levels from 4-hour and daily structure and the 50/200-day EMAs, wider stops, targets from 2.5:1, the 20-day dollar and yield trend.",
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
      "liquidity-sweep": "Price briefly broke a prior low (or high) to trigger stops, then closed back: the other side stepped in.",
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
          return `${eventName(p.name)} in ${p.hoursAway}h (${shortDate(Date.parse(p.time) / 1000, "en-US")} UTC) can move gold ${p.move}, often straight through nearby levels. Waiting for the zone avoids entering just before that spike.`;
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
    dailyLoss: "Max daily drawdown (%)",
    dailyLossError: (min: string, max: string) => `Use ${min}–${max}%`,
    dailyLossTip: "Gold Desk refuses new orders once today's loss on the account (closed plus open trades, since 00:00 UTC) reaches this share of the day's starting balance.",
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

  desk: {
    title: "Trading desk",
    ownerNote: "Only you see this: it reads your own MT5 account.",
    account: { demo: "Demo account", contest: "Contest account", real: "REAL account", unknown: "MT5 account" } as Record<
      "demo" | "contest" | "real" | "unknown",
      string
    >,
    positions: {
      title: "Live positions",
      caption: "Open positions on your MT5 account",
      cols: {
        ticket: "Ticket",
        type: "Type",
        volume: "Volume",
        open: "Open price",
        current: "Current price",
        sl: "SL",
        tp: "TP",
        pnl: "Floating P&L",
      },
      buy: "Buy",
      sell: "Sell",
      manual: "MT5",
      manualTip: "Opened by hand in MT5, not by Gold Desk",
      empty: "No open positions.",
      pending: (n: number) => `Pending orders (${n})`,
      pendingCaption: "Pending orders on your MT5 account",
      pendingCols: { price: "Price", expires: "Expires" },
      kind: { limit: "limit", stop: "stop", stop_limit: "stop limit" } as Record<"limit" | "stop" | "stop_limit", string>,
      never: "GTC",
      equity: "Equity",
      balance: "Balance",
      floating: "Floating P&L",
      today: "Today (account)",
      todayApprox: "Approximate: the broker's clock offset isn't known yet, so the day may be off by a few hours.",
      updated: (time: string) => `Updated ${time}`,
      stale: "Not updating: showing the last data received",
      loading: "Loading positions…",
      error: "Can't reach MT5. If you need to close positions, use the MT5 terminal directly.",
      retry: "Retry",
      limit: {
        label: "Today's loss vs your daily limit",
        value: (loss: string, limit: string) => `${loss}% of ${limit}%`,
        near: "Close to your daily limit",
        reached: "Daily limit reached: new orders are blocked",
        server: "server limit",
        unknown: "Can't compute today's %",
        unknownBlocked: "New orders are refused until today's result can be computed.",
      },
    },
    perf: {
      title: "Account performance",
      subtitle: (days: number) => `XAUUSD closed deals on your MT5 account, last ${days} days`,
      vsTrack: "Your account's real results. The signal track record is a separate panel.",
      period: "Period",
      days: (n: number) => `${n}d`,
      winRate: "Win rate",
      maxDrawdown: "Max drawdown",
      profitFactor: "Profit factor",
      totalTrades: "Total trades",
      winsLosses: (w: number, l: number) => `${w} won · ${l} lost`,
      noDecided: "No closed trades yet",
      ddNote: "Largest fall of the balance",
      pfNote: (won: string, lost: string) => `${won} won / ${lost} lost`,
      pfNone: "No losing trades yet",
      net: (amount: string) => `Net ${amount}`,
      approximate: "Approximate: the broker's clock offset isn't known yet, so the period's edges may be off by a few hours.",
      loading: "Loading performance…",
      error: "Couldn't load your MT5 history.",
      retry: "Retry",
    },
    kill: {
      button: "Close all & pause trading",
      hint: "Closes every XAUUSD position at market, cancels pending orders and blocks new orders.",
      title: "Close everything and pause trading?",
      body: (positions: number, orders: number) =>
        `${positions} open ${positions === 1 ? "position" : "positions"} will be closed at market, ${orders} pending ${orders === 1 ? "order" : "orders"} cancelled, and new orders blocked until you resume.`,
      nothingOpen: "Nothing is open right now: trading will just be paused, and new orders blocked until you resume.",
      unknown: "Your positions couldn't be loaded just now, so this closes whatever is open on XAUUSD in MT5.",
      unreachable: "MT5 isn't answering right now: the stop may not reach it. Be ready to close positions in the terminal.",
      slippage: "In a fast market, closes can fill away from the last price.",
      confirm: "Close all & pause",
      cancel: "Cancel",
      working: "Closing…",
      done: "Everything is closed and trading is paused.",
      remaining: (n: number) => `${n} still open: check MT5 and close ${n === 1 ? "it" : "them"} there if needed.`,
      results: "What happened",
      position: "Position",
      order: "Order",
      closed: "Closed",
      cancelled: "Cancelled",
      failed: "Failed",
      error: "The stop didn't complete.",
      last: "Last emergency stop",
      duplicate: "This is the earlier result: nothing was left open.",
      notPersisted: "The pause couldn't be saved on your PC: if the bridge restarts, trading resumes. Keep MT5's Algo Trading off to be safe.",
      reason: (r: string) => `Reason: ${r}`,
      retry: "Try again",
      close: "Close",
      paused: (when: string) => `Trading paused since ${when}`,
      pausedNote: "Gold Desk won't send new orders until you resume. Trading by hand in MT5 isn't blocked.",
      resume: "Resume trading",
      resumeTitle: "Resume trading?",
      resumeBody: "Gold Desk will be allowed to send new orders again.",
      resumeConfirm: "Resume",
      resuming: "Resuming…",
      resumeError: "Couldn't resume trading.",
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
    rule: "A trade needs: the higher chart's ADX above 20 and rising, the chart's own ADX above 20, a setup from the four books, and reward at least twice the risk after spread.",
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
      flag: "Murphy · Bulkowski",
      "false-breakout": "Kathy Lien",
      "perfect-order": "Kathy Lien",
      "spike-high1": "Al Brooks",
      "high2-ema": "Al Brooks",
      "range-bounce": "Murphy · Brooks",
    } satisfies Record<SetupPattern, string>,
    triggered: (tf: string, dirTf: string, time: string) => `${tf} chart, trend confirmed on ${dirTf} · triggered ${time}`,
    entry: "Entry",
    stopLoss: "Stop loss",
    takeProfit: "Take profit",
    rr: "Reward : risk",
    lots: (lots: string) => `${lots} lot for your risk`,
    lock: "Set & Forget: the signal is active, so make no changes until the stop loss or take profit is hit.",
    lockedNote: "Locked on this device until price reaches the stop loss or take profit. Later signals don't change it.",
    finished: (target: boolean): string => (target ? "The last setup reached its take profit." : "The last setup reached its stop loss."),
    signIn: "Sign in to see the setup's entry, stop loss and take profit.",
  },

  strategy: {
    label: "Strategy",
    explain:
      "Strict Trend trades only confirmed trends, with the four books' patterns: few setups, the most selective. Active / Range also trades sideways markets: a bounce off a tested support or resistance while ADX is below 20, when its confidence checklist scores 60 or more. More setups, less selective. Alerts go out for Strict Trend setups only.",
    name: { trend: "Strict Trend", range: "Active / Range" } as Record<"trend" | "range", string>,
    tip: {
      trend: "Default. Only with a confirmed trend (ADX above 20 and rising).",
      range: "Sideways markets: bounces off support and resistance while ADX is below 20.",
    } as Record<"trend" | "range", string>,
    rangeNote: "Range mode: more setups in sideways markets, less selective than Strict Trend. Confidence is a checklist score, not a win probability. No alerts are sent for range setups.",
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
    brokerPosition: "MT5 position",
    brokerOrder: "MT5 pending order",
    manual: "Opened in the terminal",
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
    inAccount: (ticket: string, lots: string, pnl: string): string => `In your MT5 account: #${ticket}, ${lots} lot, ${pnl}`,
    updated: "Updated every 3 seconds from MT5",
    activeEmpty: "No open trades. A trade opens when a pending setup's bar closes inside its entry zone.",
    activeSignIn: "Sign in to follow the active trade's entry, stop loss, take profit and P&L live.",
    brokerError: "Couldn't load your MT5 positions. They're also in the trading desk below.",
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
    condTrend: (dirTf: string, up: boolean, adx: string): string => `The ${dirTf} trend stays ${up ? "up" : "down"}: ADX ${adx}, above 20 and rising`,
    condAdx: (tf: string, adx: string): string => `The ${tf} chart's ADX stays above 20 (now ${adx})`,
    inZone: "Price is inside the zone now",
    away: (d: string): string => `${d} from the zone`,
    pastZone: (long: boolean): string => (long ? "Price is above the zone: a close here is skipped" : "Price is below the zone: a close here is skipped"),
    pendingEmpty: "No setup is waiting for a close right now.",
    noTrend: "No chart in this mode has a confirmed trend (ADX above 20 and rising), so nothing can trigger.",
    noPattern: "The trend is there, but no pattern is ready to trigger on the next close.",
    pendingSignIn: "Sign in to see each setup's entry zone, stop loss and take profit.",
    oneAtATime: "A trade is running. Set and forget: a setup that triggers now doesn't replace it.",
    orderKind: { limit: "Limit", stop: "Stop", stop_limit: "Stop limit" } as Record<"limit" | "stop" | "stop_limit", string>,
    orderPrice: "Order price",
    expires: "Expires",
    never: "Until cancelled",
    close: "Close",
    closeLabel: (ticket: string): string => `Close position #${ticket}`,
    closeConfirm: (ticket: string): string => `Close #${ticket} at market?`,
    closeNow: "Close now",
    closeKeep: "Keep",
    closing: "Closing…",
    closed: "Closed",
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
  return `${WEEKDAY[lang][d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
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
    broker: "Брокер",
  },

  ticker: {
    feed: {
      live: "Finnhub-аас шууд",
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
      `Амжилтын хувьд зөвхөн орох түвшиндээ хүрээд дараа нь ашиг авах 1 (ашигтай) эсвэл алдагдал зогсоох (алдагдалтай)-д хүрсэн дохиог тооцно. Нэг лаа хоёуланд нь хүрвэл алдагдалд тооцно. Үнийг ${basis} фьючерсээр бүртгэж үнэлнэ.`,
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
    loading: (tf: string) => `Yahoo Finance-аас ${tf} алтны лаа ачаалж байна…`,
    unavailable: (error: string, hasLive: boolean) =>
      `Графикийн түүх ачаалагдсангүй: ${error} ${hasLive ? "Хуудас нээгдсэнээс хойших шууд арилжаагаар үүсгэсэн лааг харуулж байна." : "Шууд арилжаа ирэх тусам лаа үүснэ."}`,
    signInLevels: "Орох үнэ, алдагдал зогсоох, ашиг авах түвшнийг график дээр харахын тулд нэвтэрнэ үү.",
    waitNoLevels: "Зах зээл саармаг үед арилжааны түвшин зурахгүй: зөвхөн идэвхтэй загвар байх үед гарна.",
    source: (name: string, ticker: string, shift: string | null, matched: boolean) =>
      `Түүх: Yahoo Finance-ийн COMEX ${name} фьючерс (${ticker}), ${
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

  trade: {
    button: (buy: boolean) => `Одоо арилжаалах: XAU/USD ${buy ? "Авах" : "Зарах"}`,
    setupNote: "Загварын тогтмол алдагдал зогсоох, ашиг авах түвшинтэй зах зээлийн захиалга. Одоо орвол ашиг:эрсдэл 2:1-ээс бага бол захиалга хийгдэхгүй.",
    checking: "MT5 холболтыг шалгаж байна…",
    manualButton: (buy: boolean, lots: string) => (buy ? `Авах (Buy) · ${lots} лот` : `Зарах (Sell) · ${lots} лот`),
    manualHint: "Энэ картын алдагдал зогсоох, ашиг авах 1 түвшинтэй зах зээлийн гар захиалга. Эхлээд хянана.",
    manualNote: "Системийн загвар биш, таны өөрийн арилжаа: энэ картын алдагдал зогсоох, ашиг авах 1 түвшинтэй зах зээлийн захиалга тул 2:1-ийн доод хязгаар байхгүй. Батлахаасаа өмнө доорх ашиг:эрсдэлийг шалгана уу.",
    rr: "Ашиг : эрсдэл",
    pin: "Арилжааны PIN",
    pinHint: "Сервер захиалга бүрт шаарддаг (TRADE_PIN). 5 удаа буруу оруулбал захиалга 15 минут түгжигдэнэ.",
    toastPlaced: (buy: boolean, lots: string) => `${buy ? "Авах" : "Зарах"} захиалга хийгдлээ: ${lots} лот`,
    toastRejected: "Захиалга татгалзагдсан",
    toastUnknown: "Үр дүн тодорхойгүй: MT5-аа шалгана уу",
    toastFailed: "Захиалга илгээгдсэнгүй",
    codes: {
      DAILY_LOSS_LIMIT: "Өдрийн дээд алдагдлын хязгаарт хүрсэн тул шинэ захиалга хаагдсан. Маргааш (UTC) дахин нээгдэнэ.",
      TRADING_HALTED: "Арилжаа зогссон байна (Бүгдийг хааж зогсоох товчоор). Арилжааны самбараас сэргээнэ үү.",
      TOO_LATE: "Загвар идэвхжсэнээс хойш үнэ хөдөлсөн тул одоо орвол ашиг:эрсдэл 2:1-ээс бага. Дараагийн загварыг хүлээнэ үү.",
      SETUP_CHANGED: "Энэ загвар идэвхгүй болсон. Шинэчилж одоогийн загварыг харна уу.",
      NO_SIGNAL: "Саармаг (Хүлээх): арилжаалах идэвхтэй загвар алга.",
      PRICE_MOVED: "Захиалгыг хянаснаас хойш үнэ зөвшөөрөгдөх хэмжээнээс их хөдөлсөн. Захиалгыг дахин хянана уу.",
      SEAL_EXPIRED: "Хянасан захиалга 3 минутаас хуучирсан. Захиалгыг дахин хянана уу.",
    },
  },

  mode: {
    label: "Арилжааны горим",
    name: MODE_NAME.mn,
    blurb: {
      scalp: "Хэдэн минутаас 1–2 цаг · M5/M15 түвшин · ойрхон зогсоолт",
      day: "Тухайн өдөртөө хаана · M30/H1, сешн ба өдрийн түвшин",
      swing: "Хэдэн өдрөөс долоо хоног · H4/D1 бүтэц, урт хугацааны EMA",
    },
    tip: {
      scalp: "Скальп: маш богино арилжаа. 5 ба 15 минутын лааны түвшин, бага зогсоолт, 1.5:1-ээс эхлэх зорилт, зөвхөн дараагийн 4 цагийн мэдээ тооцогдоно.",
      day: "Өдрийн арилжаа: тухайн өдөртөө орж гарна. 30 минут ба цагийн лаа, сешн ба өдрийн дээд/доод цэг, 2:1-ээс эхлэх зорилт, 24 цагийн доторх мэдээ.",
      swing: "Свинг: хэдэн өдрөөс долоо хоног барина. 4 цаг ба өдрийн бүтэц, 50/200 өдрийн EMA, өргөн зогсоолт, 2.5:1-ээс эхлэх зорилт, доллар ба өгөөжийн 20 хоногийн чиг хандлага.",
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
      "liquidity-sweep": "Үнэ өмнөх доод (эсвэл дээд) цэгийг түр нэвтэлж, зогсоох захиалгуудыг идэвхжүүлээд буцаж хаагдсан: эсрэг тал орж ирсэн.",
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
          return `${eventName(p.name)} ${p.hoursAway} цагийн дараа (${shortDate(Date.parse(p.time) / 1000, "mn-MN")} UTC) гарах бөгөөд алтыг ${p.move} хөдөлгөж, ойрын түвшнүүдийг амархан нэвтэлж болно. Бүсийг хүлээвэл огцом хөдөлгөөний яг өмнө орохоос сэргийлнэ.`;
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
    dailyLoss: "Өдрийн дээд алдагдал (%)",
    dailyLossError: (min: string, max: string) => `${min}–${max}% хооронд оруулна уу`,
    dailyLossTip: "Өнөөдрийн дансны алдагдал (хаагдсан болон нээлттэй арилжаа, 00:00 UTC-ээс хойш) өдрийн эхний үлдэгдлийн энэ хувьд хүрэхэд Gold Desk шинэ захиалга хүлээж авахаа болино.",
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

  desk: {
    title: "Арилжааны самбар",
    ownerNote: "Үүнийг зөвхөн та харна: таны MT5 дансны мэдээллийг уншдаг.",
    account: { demo: "Демо данс", contest: "Тэмцээний данс", real: "БОДИТ данс", unknown: "MT5 данс" },
    positions: {
      title: "Нээлттэй позицууд",
      caption: "Таны MT5 дансны нээлттэй позицууд",
      cols: {
        ticket: "Тикет",
        type: "Төрөл",
        volume: "Хэмжээ",
        open: "Нээсэн үнэ",
        current: "Одоогийн үнэ",
        sl: "SL",
        tp: "TP",
        pnl: "Хөвөгч ашиг/алдагдал",
      },
      buy: "Авах",
      sell: "Зарах",
      manual: "MT5",
      manualTip: "Gold Desk биш, MT5 дээр гараар нээсэн",
      empty: "Нээлттэй позиц алга.",
      pending: (n: number) => `Хүлээгдэж буй захиалга (${n})`,
      pendingCaption: "Таны MT5 дансны хүлээгдэж буй захиалгууд",
      pendingCols: { price: "Үнэ", expires: "Дуусах" },
      kind: { limit: "лимит", stop: "стоп", stop_limit: "стоп лимит" },
      never: "Цуцлах хүртэл",
      equity: "Эквити",
      balance: "Үлдэгдэл",
      floating: "Хөвөгч ашиг/алдагдал",
      today: "Өнөөдөр (данс)",
      todayApprox: "Ойролцоо: брокерын цагийн зөрүү хараахан тодорхойгүй тул өдөр хэдэн цагаар зөрж болно.",
      updated: (time: string) => `${time}-д шинэчилсэн`,
      stale: "Шинэчлэгдэхгүй байна: хамгийн сүүлд ирсэн өгөгдлийг харуулж байна",
      loading: "Позицуудыг ачаалж байна…",
      error: "MT5-тай холбогдож чадсангүй. Позиц хаах шаардлагатай бол MT5 терминал дээрээ шууд хаана уу.",
      retry: "Дахин оролдох",
      limit: {
        label: "Өнөөдрийн алдагдал ба өдрийн хязгаар",
        value: (loss: string, limit: string) => `${limit}%-ийн ${loss}%`,
        near: "Өдрийн хязгаартаа ойртож байна",
        reached: "Өдрийн хязгаарт хүрсэн: шинэ захиалга хаагдсан",
        server: "серверийн хязгаар",
        unknown: "Өнөөдрийн хувийг тооцох боломжгүй",
        unknownBlocked: "Өнөөдрийн үр дүнг тооцох хүртэл шинэ захиалга хүлээж авахгүй.",
      },
    },
    perf: {
      title: "Дансны гүйцэтгэл",
      subtitle: (days: number) => `Таны MT5 дансны XAUUSD хаагдсан арилжаа, сүүлийн ${days} хоног`,
      vsTrack: "Таны дансны бодит үр дүн. Дохионы түүх тусдаа хэсэгт байгаа.",
      period: "Хугацаа",
      days: (n: number) => `${n}х`,
      winRate: "Ялалтын хувь",
      maxDrawdown: "Хамгийн их уналт",
      profitFactor: "Ашгийн коэффициент",
      totalTrades: "Нийт арилжаа",
      winsLosses: (w: number, l: number) => `${w} ашигтай · ${l} алдагдалтай`,
      noDecided: "Хаагдсан арилжаа алга",
      ddNote: "Үлдэгдлийн хамгийн их бууралт",
      pfNote: (won: string, lost: string) => `${won} ашиг / ${lost} алдагдал`,
      pfNone: "Алдагдалтай арилжаа хараахан алга",
      net: (amount: string) => `Цэвэр ${amount}`,
      approximate: "Ойролцоо: брокерын цагийн зөрүү хараахан тодорхойгүй тул хугацааны эхлэл, төгсгөл хэдэн цагаар зөрж болно.",
      loading: "Гүйцэтгэлийг ачаалж байна…",
      error: "MT5-ийн түүхийг ачаалж чадсангүй.",
      retry: "Дахин оролдох",
    },
    kill: {
      button: "Бүгдийг хааж, арилжааг зогсоох",
      hint: "XAUUSD-ийн бүх позицийг зах зээлийн үнээр хааж, хүлээгдэж буй захиалгыг цуцалж, шинэ захиалгыг хориглоно.",
      title: "Бүгдийг хааж, арилжааг зогсоох уу?",
      body: (positions: number, orders: number) =>
        `${positions} нээлттэй позиц зах зээлийн үнээр хаагдаж, хүлээгдэж буй ${orders} захиалга цуцлагдана. Та дахин эхлүүлэх хүртэл шинэ захиалга хориглогдоно.`,
      nothingOpen: "Одоогоор нээлттэй зүйл алга: зөвхөн арилжааг зогсоож, таныг сэргээх хүртэл шинэ захиалгыг хориглоно.",
      unknown: "Позицуудыг одоо ачаалж чадсангүй, тиймээс MT5 дээрх XAUUSD-ийн нээлттэй бүх зүйлийг хаана.",
      unreachable: "MT5 одоогоор хариу өгөхгүй байна: зогсоох тушаал хүрэхгүй байж магадгүй. Терминал дээрээ позицуудыг хаахад бэлэн байгаарай.",
      slippage: "Зах зээл хурдан хөдөлж байвал сүүлийн үнээс өөр үнээр хаагдаж болно.",
      confirm: "Бүгдийг хааж зогсоох",
      cancel: "Болих",
      working: "Хааж байна…",
      done: "Бүгд хаагдаж, арилжаа зогслоо.",
      remaining: (n: number) => `${n} нээлттэй үлдлээ: MT5 дээрээ шалгаж, шаардлагатай бол тэндээс хаана уу.`,
      results: "Үр дүн",
      position: "Позиц",
      order: "Захиалга",
      closed: "Хаагдсан",
      cancelled: "Цуцлагдсан",
      failed: "Амжилтгүй",
      error: "Зогсоох үйлдэл дуусаагүй.",
      last: "Сүүлийн яаралтай зогсолт",
      duplicate: "Энэ бол өмнөх үр дүн: нээлттэй зүйл үлдээгүй.",
      notPersisted: "Зогсолтыг таны компьютер дээр хадгалж чадсангүй: бридж дахин асвал арилжаа сэргэнэ. Аюулгүйн үүднээс MT5-ийн Algo Trading-ийг унтраастай байлгаарай.",
      reason: (r: string) => `Шалтгаан: ${r}`,
      retry: "Дахин оролдох",
      close: "Хаах",
      paused: (when: string) => `${when}-с хойш арилжаа зогссон`,
      pausedNote: "Таныг дахин эхлүүлэх хүртэл Gold Desk шинэ захиалга илгээхгүй. MT5 дээр гараар арилжаалахыг хориглохгүй.",
      resume: "Арилжааг сэргээх",
      resumeTitle: "Арилжааг сэргээх үү?",
      resumeBody: "Gold Desk дахин шинэ захиалга илгээх боломжтой болно.",
      resumeConfirm: "Сэргээх",
      resuming: "Сэргээж байна…",
      resumeError: "Арилжааг сэргээж чадсангүй.",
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
    rule: "Арилжаанд: дээд графикийн ADX 20-иос дээш ба өсөж буй, тухайн графикийн ADX 20-иос дээш, дөрвөн номын нэг загвар, спрэдийг тооцоод ашиг нь эрсдэлээс дор хаяж 2 дахин их байх шаардлагатай.",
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
      flag: "Murphy · Bulkowski",
      "false-breakout": "Kathy Lien",
      "perfect-order": "Kathy Lien",
      "spike-high1": "Al Brooks",
      "high2-ema": "Al Brooks",
      "range-bounce": "Murphy · Brooks",
    } satisfies Record<SetupPattern, string>,
    triggered: (tf: string, dirTf: string, time: string) => `${tf} график, чиг хандлагыг ${dirTf} баталсан · ${time}-д идэвхжсэн`,
    entry: "Орох үнэ",
    stopLoss: "Алдагдал зогсоох",
    takeProfit: "Ашиг авах",
    rr: "Ашиг : Эрсдэл",
    lots: (lots: string) => `Таны эрсдэлд ${lots} лот`,
    lock: "Set & Forget: Дохио идэвхжсэн тул SL эсвэл TP хүртэл өөрчлөлт хийхгүй хүлээнэ үү.",
    lockedNote: "Үнэ алдагдал зогсоох эсвэл ашиг авах түвшинд хүртэл энэ төхөөрөмж дээр түгжигдсэн. Дараагийн дохио үүнийг өөрчлөхгүй.",
    finished: (target: boolean) => (target ? "Өмнөх загвар ашиг авах түвшинд хүрсэн." : "Өмнөх загвар алдагдал зогсоох түвшинд хүрсэн."),
    signIn: "Загварын орох үнэ, алдагдал зогсоох, ашиг авахыг харахын тулд нэвтэрнэ үү.",
  },

  strategy: {
    label: "Стратеги",
    explain:
      "Хатуу чиг хандлага нь зөвхөн батлагдсан чиг хандлагатай үед дөрвөн номын загвараар арилжаална: цөөн загвар, хамгийн сонгомол. Идэвхтэй / Хүрээ нь хажуу тийш хөдөлж буй зах зээлд ч арилжаална: ADX 20-оос доош үед шалгагдсан дэмжлэг эсвэл эсэргүүцлээс ойлт, итгэлийн шалгуур 60 ба түүнээс дээш оноо авбал. Илүү олон загвар, бага сонгомол. Мэдэгдэл зөвхөн Хатуу чиг хандлагын загварт илгээгдэнэ.",
    name: { trend: "Хатуу чиг хандлага", range: "Идэвхтэй / Хүрээ" },
    tip: {
      trend: "Үндсэн. Зөвхөн батлагдсан чиг хандлагатай үед (ADX 20-оос дээш, өсөж буй).",
      range: "Хажуу тийш зах зээл: ADX 20-оос доош үед дэмжлэг, эсэргүүцлээс ойлт.",
    },
    rangeNote: "Хүрээний горим: хажуу тийш зах зээлд илүү олон загвар, Хатуу чиг хандлагаас бага сонгомол. Итгэлийн оноо бол шалгуурын оноо, ялах магадлал биш. Хүрээний загварт мэдэгдэл илгээхгүй.",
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
    brokerPosition: "MT5 позиц",
    brokerOrder: "MT5 хүлээгдэж буй захиалга",
    manual: "Терминалаас нээсэн",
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
    inAccount: (ticket: string, lots: string, pnl: string) => `Таны MT5 данс: #${ticket}, ${lots} лот, ${pnl}`,
    updated: "MT5-аас 3 секунд тутам шинэчлэгдэнэ",
    activeEmpty: "Нээлттэй арилжаа алга. Хүлээгдэж буй загварын лаа орох бүсэд хаагдмагц арилжаа нээгдэнэ.",
    activeSignIn: "Идэвхтэй арилжааны орох үнэ, алдагдал зогсоох, ашиг авах түвшин болон ашиг/алдагдлыг шууд харахын тулд нэвтэрнэ үү.",
    brokerError: "MT5 позицуудыг ачаалж чадсангүй. Доорх арилжааны хэсэгт мөн харагдана.",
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
    condTrend: (dirTf: string, up: boolean, adx: string) => `${dirTf} чиг хандлага ${up ? "өсөх" : "буурах"} хэвээр: ADX ${adx}, 20-оос дээш, өсөж буй`,
    condAdx: (tf: string, adx: string) => `${tf} графикийн ADX 20-оос дээш хэвээр (одоо ${adx})`,
    inZone: "Үнэ одоо бүсийн дотор байна",
    away: (d: string) => `бүс хүртэл ${d}`,
    pastZone: (long: boolean) => (long ? "Үнэ бүсээс дээш байна: энд хаагдвал алгасна" : "Үнэ бүсээс доош байна: энд хаагдвал алгасна"),
    pendingEmpty: "Одоогоор лаа хаагдахыг хүлээж буй загвар алга.",
    noTrend: "Энэ горимын аль ч графикт батлагдсан чиг хандлага (ADX 20-оос дээш, өсөж буй) алга тул юу ч идэвхжихгүй.",
    noPattern: "Чиг хандлага бий, гэхдээ дараагийн лааны хаалтаар идэвхжих загвар алга.",
    pendingSignIn: "Загвар бүрийн орох бүс, алдагдал зогсоох, ашиг авах түвшинг харахын тулд нэвтэрнэ үү.",
    oneAtATime: "Арилжаа явагдаж байна. Тохируулаад орхих зарчмаар одоо идэвхжсэн загвар үүнийг солихгүй.",
    orderKind: { limit: "Limit", stop: "Stop", stop_limit: "Stop limit" },
    orderPrice: "Захиалгын үнэ",
    expires: "Дуусах",
    never: "Цуцлах хүртэл",
    close: "Хаах",
    closeLabel: (ticket: string) => `#${ticket} позицийг хаах`,
    closeConfirm: (ticket: string) => `#${ticket}-г зах зээлийн үнээр хаах уу?`,
    closeNow: "Одоо хаах",
    closeKeep: "Үлдээх",
    closing: "Хааж байна…",
    closed: "Хаагдсан",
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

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
import { fmtLevel, fmtSigned, fmtUsd } from "@/lib/format";
import type { MacroDriver, PlanPoint, PlanStage, Recommendation, RiskLevel, TrendKind } from "@/lib/types";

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
  | "riskScore";

const ratio = (n: number) => `${n.toFixed(1)}:1`;
const usd = (n: number) => fmtUsd(Math.abs(n));
const L = (n: number) => fmtLevel(n);

/** Hours as "~22h" / "~1.5 days" style text. */
const hoursText = (h: number, hour: string, day: string) =>
  h < 36 ? `~${Math.max(1, Math.round(h))}${hour}` : `~${Math.round((h / 24) * 2) / 2}${day}`;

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
    timeframe: (holdHours?: number) => `H1 swing${holdHours !== undefined ? `, resolves in ${hoursText(holdHours, "h", " days")}` : ""}`,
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
    loading: "Loading 7 days of H1 candles from Yahoo Finance…",
    unavailable: (error: string, hasLive: boolean) =>
      `Chart history unavailable: ${error} ${hasLive ? "Showing candles built from live trades since this page opened." : "Candles will build from live trades as they arrive."}`,
    signInLevels: "Sign in to see the entry zone, stop and targets drawn on the chart.",
    source: (name: string, ticker: string, shift: string | null, matched: boolean) =>
      `History: COMEX ${name} futures (${ticker}) from Yahoo Finance, ${
        shift === null
          ? "not yet aligned to spot (waiting for the first live trade)."
          : matched
            ? `shifted ${shift} to OANDA spot, measured at matching timestamps. The forming candle is live from Finnhub.`
            : `shifted ${shift} to OANDA spot (provisional: Yahoo's quote is delayed, so this is refined within about 10 minutes).`
      }`,
    legend: {
      entryZone: "Entry zone",
      targets: "Take profit 1 and 2",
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
    holdButton: "Trade now: no setup (Hold)",
    holdNote: "No trade: the signal is Hold. The button turns on when the verdict is Buy or Sell.",
    checking: "Checking the MT5 connection…",
  },

  advisor: {
    title: "Beginner Tip",
    region: "Advice for beginners",
    hold: "The market is currently unpredictable. The safest thing to do right now is to wait and protect your money.",
    buy: "The algorithm sees an upward trend. If you decide to Buy, please make sure your 'Stop loss' is set in your broker app to prevent large losses if the market suddenly drops.",
    sell: "The algorithm sees a downward trend. If you decide to Sell, remember to use proper position sizing and always set a 'Stop loss'.",
  },

  tip: {
    label: (term: string) => `What is ${term}?`,
    conviction: "How strongly the inputs agree, from 0 (evenly split) to 100 (every input points the same way).",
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
  } satisfies Record<Term | "label", string | ((term: string) => string)>,
};

export type Dict = typeof en;

/** Calendar events by their English name. */
const EVENT_MN: Record<string, string> = {
  "US nonfarm payrolls": "АНУ-ын хөдөө аж ахуйн бус ажлын байр (NFP)",
  "Fed rate decision": "ХНС-ийн бодлогын хүүгийн шийдвэр",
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
    timeframe: (holdHours?: number) =>
      `H1 свинг${holdHours !== undefined ? `, ${hoursText(holdHours, " цагт", " хоногт")} шийдэгдэнэ` : ""}`,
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
    loading: "Yahoo Finance-аас 7 хоногийн H1 лаа ачаалж байна…",
    unavailable: (error: string, hasLive: boolean) =>
      `Графикийн түүх ачаалагдсангүй: ${error} ${hasLive ? "Хуудас нээгдсэнээс хойших шууд арилжаагаар үүсгэсэн лааг харуулж байна." : "Шууд арилжаа ирэх тусам лаа үүснэ."}`,
    signInLevels: "Орох бүс, алдагдал зогсоох, зорилтуудыг график дээр харахын тулд нэвтэрнэ үү.",
    source: (name: string, ticker: string, shift: string | null, matched: boolean) =>
      `Түүх: Yahoo Finance-ийн COMEX ${name} фьючерс (${ticker}), ${
        shift === null
          ? "спот үнэд хараахан тааруулаагүй (анхны шууд арилжааг хүлээж байна)."
          : matched
            ? `OANDA спот руу ${shift} шилжүүлсэн (ижил цагийн үнээр хэмжсэн). Одоогийн лаа Finnhub-аас шууд.`
            : `OANDA спот руу ${shift} шилжүүлсэн (түр: Yahoo-ийн үнэ хоцордог тул 10 орчим минутын дотор нарийвчилна).`
      }`,
    legend: {
      entryZone: "Орох бүс",
      targets: "Ашиг авах 1 ба 2",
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
    holdButton: "Арилжаалах боломжгүй (Хүлээх)",
    holdNote: "Арилжаа алга: дохио Хүлээх байна. Шийдвэр Авах эсвэл Зарах болоход товч идэвхжинэ.",
    checking: "MT5 холболтыг шалгаж байна…",
  },

  advisor: {
    title: "Зөвлөгөө",
    region: "Анхлан суралцагчдад зориулсан зөвлөгөө",
    hold: "Одоогоор зах зээлийн чиглэл тодорхойгүй байна. Арилжаанд орохгүй хүлээж, мөнгөө хамгаалах нь хамгийн зөв сонголт юм.",
    buy: "Систем өсөх хандлагыг харж байна. Хэрэв та 'Авах' үйлдэл хийвэл, гэнэтийн уналтаас сэргийлж брокерын апп дээрээ заавал 'Stop loss' (Алдагдал зогсоох) тохируулаарай.",
    sell: "Систем унах хандлагыг харж байна. Хэрэв та 'Зарах' үйлдэл хийхээр шийдсэн бол, хэмжээгээ (Lot) багаар сонгож, заавал 'Stop loss' тавиарай.",
  },

  tip: {
    label: (term: string) => `${term} гэж юу вэ?`,
    conviction: "Үзүүлэлтүүд хэр нэг чиглэлд байгааг 0 (тэнцүү хуваагдсан)-аас 100 (бүгд нэг чиглэлд) хүртэл хэмжинэ.",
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
  },
};

export const DICTIONARIES: Record<Lang, Dict> = { en, mn };

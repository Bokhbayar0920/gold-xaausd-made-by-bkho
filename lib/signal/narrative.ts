/**
 * "Why this call", written from the engine's numbers. Every sentence is
 * built from a scored input or a computed level, so the text can only
 * say what the data says.
 */
import { fmtLevel, fmtSigned } from "../format";
import type { SignalComponent } from "../market-api";
import type { Direction, MarketSnapshot, PlanPoint, PlanStage, Recommendation } from "../types";
import type { Setup } from "./engine";

export interface NarrativeFacts {
  recommendation: Recommendation;
  direction: Direction;
  total: number;
  technical: number | null;
  fundamental: number | null;
  components: SignalComponent[];
  price: number;
  atrD: number;
  /** The trading mode's volatility unit ($): 15-minute ATR for scalps, daily ATR otherwise. */
  unit: number;
  /** How the stop is placed, e.g. "0.2× the daily ATR of $86". */
  stopNote: string;
  plan: Setup;
  long: Setup;
  short: Setup;
  ema50D?: number;
  nextEvent: MarketSnapshot["nextEvent"];
  eventInWindow: boolean;
  /** True once the event's time has passed (it stays in the window for 30 minutes). */
  eventReleased: boolean;
  thresholds: { lean: number; strong: number; neutral: number };
}

type Brief = { stage: PlanStage; points: PlanPoint[] };

export interface Narrative {
  headline: string;
  rationale: string;
  /** The headline and rationale as data (bullets, translation). */
  brief: Brief;
  summary: string;
  sections: { title: string; body: string; requiresSignIn?: boolean }[];
  flipConditions: string[];
  /** Level-free versions for signed-out visitors: the call and the why, without the numbers. */
  preview: {
    headline: string;
    rationale: string;
    brief: Brief;
    summary: string;
    sections: { title: string; body: string }[];
    flipConditions: string[];
  };
}

const L = (n: number) => fmtLevel(Math.round(n));
const usd = (n: number) => `$${Math.round(Math.abs(n))}`;
const ratio = (n: number) => `${n.toFixed(1)}:1`;
const zoneText = (s: Setup) => `${fmtLevel(s.zone.low)}–${fmtLevel(s.zone.high)}`;
const score = (n: number) => fmtSigned(n, 2);
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function eventWhen(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return `${day} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/** Strongest contributions first. */
const byImpact = (a: SignalComponent, b: SignalComponent) => Math.abs(b.weight * b.score) - Math.abs(a.weight * a.score);

function trendSentence(byId: Record<string, SignalComponent>): string {
  const d1 = byId.d1Trend;
  const h1 = byId.h1Trend;
  const h1Word = !h1.available ? "unclear" : h1.score > 0 ? "up" : h1.score < 0 ? "down" : "turning";
  if (!d1.available) return `The hourly trend is ${h1Word}; there isn't enough daily history to judge the bigger trend.`;
  const d1Word = d1.score > 0 ? "up" : d1.score < 0 ? "down" : "turning";
  if (d1.score > 0 && h1.score > 0) return "Gold is trending up on both the daily and hourly charts.";
  if (d1.score < 0 && h1.score < 0) return "Gold is trending down on both the daily and hourly charts.";
  if (d1.score < 0 && h1.score > 0) return "Gold is bouncing on the hourly chart inside a daily downtrend.";
  if (d1.score > 0 && h1.score < 0) return "Gold is pulling back on the hourly chart inside a daily uptrend.";
  // At least one trend is mixed (score 0): describe each on its own.
  return `The daily trend is ${d1Word} and the hourly trend is ${h1Word}.`;
}

function macroSentence(byId: Record<string, SignalComponent>, neutral: number): string {
  const parts: string[] = [];
  const dxy = byId.dxy;
  const y = byId.us10y;
  if (dxy.available) {
    const move = Math.abs(dxy.score) < neutral ? "the dollar is roughly flat" : `the dollar is ${dxy.score < 0 ? "up" : "down"} ${dxy.reading.replace(/^[+−]/, "")}, a ${dxy.score < 0 ? "headwind" : "tailwind"} for gold`;
    parts.push(move);
  }
  if (y.available) {
    const move = Math.abs(y.score) < neutral ? "the 10-year yield is roughly flat" : `the 10-year yield is ${y.score < 0 ? "up" : "down"} ${y.reading.replace(/^[+−]/, "")}, a ${y.score < 0 ? "headwind" : "tailwind"}`;
    parts.push(move);
  }
  if (parts.length === 0) return "Macro data is unavailable, so this call rests on the chart alone.";
  return `${capitalize(parts.join(", while "))}.`;
}

export function writeNarrative(f: NarrativeFacts): Narrative {
  const byId = Object.fromEntries(f.components.map((c) => [c.id, c])) as Record<string, SignalComponent>;
  const available = f.components.filter((c) => c.available);
  const band = f.thresholds.neutral;
  const bullish = available.filter((c) => c.score >= band).sort(byImpact);
  const bearish = available.filter((c) => c.score <= -band).sort(byImpact);
  const neutral = available.filter((c) => Math.abs(c.score) < band);
  const isLong = f.direction === "long";
  const hold = f.recommendation === "hold";
  const strong = f.recommendation === "strong_buy" || f.recommendation === "strong_sell";
  const p = f.plan;

  // Distance from price to the near edge of the zone (positive = still waiting).
  const toZone = isLong ? f.price - p.zone.high : p.zone.low - f.price;
  const atZone = toZone <= 0.1 * f.unit;
  const riskNow = Math.abs(f.price - p.stop);
  const rewardNow = Math.abs(p.tp1.price - f.price);
  const rrNow = rewardNow / riskNow;
  const rrZone = Math.abs(p.tp1.price - p.entry) / p.risk;
  const rrZone2 = Math.abs(p.tp2.price - p.entry) / p.risk;
  const event = f.nextEvent;
  const eventNote = event && f.eventInWindow
    ? f.eventReleased
      ? ` ${event.name} was released at ${eventWhen(event.time)}; expect swings of ${event.expectedMove} while the market digests it.`
      : ` ${event.name} lands ${eventWhen(event.time)}, inside the trade window, and can move gold ${event.expectedMove}.`
    : "";

  /* Verdict headline and rationale */
  let headline: string;
  let rationale: string;
  if (hold) {
    headline = "Stay flat: the evidence is split";
    rationale = `The score is ${score(f.total)}, inside the ±${f.thresholds.lean.toFixed(2)} no-trade band. Levels to watch: a long from ${zoneText(f.long)} or a short from ${zoneText(f.short)}.${eventNote}`;
  } else if (atZone) {
    headline = `${isLong ? "Buy" : "Sell"}: price is at the entry zone`;
    rationale = `From ${L(f.price)} the stop at ${L(p.stop)} is ${usd(riskNow)} away and target 1 at ${L(p.tp1.price)} is ${usd(rewardNow)} away (${ratio(rrNow)}).${eventNote}`;
  } else {
    headline = isLong ? "Buy the pullback, not the price" : "Sell the bounce, not the price";
    rationale = `Price is ${usd(toZone)} ${isLong ? "above" : "below"} the entry zone. Trading now means a ${usd(riskNow)} stop for ${usd(rewardNow)} to target 1 (${ratio(rrNow)}); waiting for the zone gives ${ratio(rrZone)}.${eventNote}`;
  }

  // The same facts as bullet-ready data. Every number here is also in the rationale above.
  const round = (n: number) => Math.round(n);
  const eventPoint: PlanPoint[] = event && f.eventInWindow
    ? [{ kind: "event", name: event.name, time: event.time, move: event.expectedMove, released: f.eventReleased }]
    : [];
  const bandPoint: PlanPoint = { kind: "no-trade-band", score: f.total, band: f.thresholds.lean };
  const brief: Brief = hold
    ? {
        stage: "split",
        points: [
          bandPoint,
          { kind: "watch", direction: "long", low: f.long.zone.low, high: f.long.zone.high },
          { kind: "watch", direction: "short", low: f.short.zone.low, high: f.short.zone.high },
          ...eventPoint,
        ],
      }
    : atZone
      ? {
          stage: "at-zone",
          points: [
            { kind: "stop", price: round(p.stop), distance: round(riskNow) },
            { kind: "target", price: round(p.tp1.price), distance: round(rewardNow), rr: rrNow },
            ...eventPoint,
          ],
        }
      : {
          stage: "wait-zone",
          points: [
            { kind: "to-zone", distance: round(toZone), direction: f.direction },
            { kind: "trade-now", risk: round(riskNow), reward: round(rewardNow), rr: rrNow },
            { kind: "wait-zone", rr: rrZone },
            ...eventPoint,
          ],
        };

  /* Summary */
  const closing = hold
    ? "Neither side has an edge yet, so the plan below is a watch level, not a trade."
    : atZone
      ? `Price is in the ${zoneText(p)} entry zone now.`
      : `The better entry is the ${zoneText(p)} zone, ${usd(toZone)} ${isLong ? "below" : "above"} the market.`;
  const summary = `${trendSentence(byId)} ${macroSentence(byId, f.thresholds.neutral)} ${closing}`;

  /* Sections */
  const fullText = (c: SignalComponent) => c.sentence;
  const publicText = (c: SignalComponent) => c.publicSentence ?? c.sentence;
  let pick = fullText;
  const join = (cs: SignalComponent[], none: string) => (cs.length ? cs.map((c) => pick(c)).join(" ") : none);
  const forSide = isLong ? bullish : bearish;
  const againstSide = isLong ? bearish : bullish;
  const neutralNote = neutral.length ? ` Neutral right now: ${neutral.map((c) => (c.label === c.label.toUpperCase() ? c.label : c.label.toLowerCase())).join(", ")}.` : "";

  const buildSections = () =>
    hold
    ? [
        { title: "What points up", body: join(bullish, "Nothing in the scored data points up right now.") },
        { title: "What points down", body: join(bearish, "Nothing in the scored data points down right now.") + neutralNote },
        {
          title: "Levels to watch",
          requiresSignIn: true,
          body: `A long would use the ${zoneText(f.long)} zone on the ${f.long.anchor.label}, stop ${L(f.long.stop)}, target ${L(f.long.tp1.price)}. A short would use the ${zoneText(f.short)} zone on the ${f.short.anchor.label}, stop ${L(f.short.stop)}, target ${L(f.short.tp1.price)}. The engine takes neither until the score leaves the ±${f.thresholds.lean.toFixed(2)} band.`,
        },
      ]
    : [
        {
          title: `The case for ${isLong ? "buying" : "selling"}`,
          body: join(forSide, "Nothing scores strongly in favour; the call rests on a narrow margin."),
        },
        {
          title: "What argues against it",
          body:
            join(
              againstSide,
              strong
                ? "Nothing in the scored data argues against it, which is why the call is strong."
                : "No input points the other way; the call is held back by inputs that are neutral.",
            ) + neutralNote,
        },
        {
          title: "Why these levels",
          requiresSignIn: true,
          body: `The entry zone ${zoneText(p)} sits on the ${p.anchor.label} at ${L(p.anchor.price)}. The stop at ${L(p.stop)} is ${usd(Math.abs((isLong ? p.zone.low : p.zone.high) - p.stop))} beyond the zone, ${f.stopNote}, so ordinary noise shouldn't reach it. Target 1 at ${L(p.tp1.price)} is the ${p.tp1.label}; target 2 at ${L(p.tp2.price)} is the ${p.tp2.label}. From the middle of the zone that's ${ratio(rrZone)} and ${ratio(rrZone2)}.`,
        },
      ];

  const sections = buildSections();
  pick = publicText;
  const publicSections = buildSections()
    .filter((sec) => !("requiresSignIn" in sec && sec.requiresSignIn))
    .map(({ title, body }) => ({ title, body }));
  pick = fullText;

  /* What would change the call */
  const flips: string[] = [];
  let emaFlip: { full: string; public: string } | null = null;
  if (!hold) flips.push(`An hourly close ${isLong ? "below" : "above"} ${L(p.stop)} cancels the ${isLong ? "long" : "short"}.`);
  const { lean, strong: strongT } = f.thresholds;
  const now = `It's ${score(f.total)} now.`;
  switch (f.recommendation) {
    case "strong_buy": flips.push(`The call drops to Buy if the score falls below +${strongT.toFixed(2)}. ${now}`); break;
    case "buy": flips.push(`The call upgrades to Strong buy above a score of +${strongT.toFixed(2)} and drops to Hold below +${lean.toFixed(2)}. ${now}`); break;
    case "hold": flips.push(`The call turns to Buy above a score of +${lean.toFixed(2)} or Sell below −${lean.toFixed(2)}. ${now}`); break;
    case "sell": flips.push(`The call upgrades to Strong sell below a score of −${strongT.toFixed(2)} and eases to Hold above −${lean.toFixed(2)}. ${now}`); break;
    case "strong_sell": flips.push(`The call eases to Sell if the score rises above −${strongT.toFixed(2)}. ${now}`); break;
  }
  if (f.ema50D !== undefined && Number.isFinite(f.ema50D)) {
    const above = f.price >= f.ema50D;
    const effect = `would turn the daily trend ${above ? "against longs" : "in favour of longs"}.`;
    emaFlip = {
      full: `A daily close ${above ? "below" : "above"} the 50-day EMA at ${L(f.ema50D)} ${effect}`,
      public: `A daily close ${above ? "below" : "above"} the 50-day EMA ${effect}`,
    };
    flips.push(emaFlip.full);
  }
  if (!hold && (byId.dxy.available || byId.us10y.available)) {
    flips.push(
      isLong
        ? "A dollar rally of 0.5% or more on the day, or the 10-year yield up 8 bp, would turn the macro read fully against gold."
        : "A 0.5% drop in the dollar, or the 10-year yield down 8 bp, would turn the macro read fully in gold's favour.",
    );
  }
  if (event && f.eventInWindow) {
    flips.push(
      f.eventReleased
        ? `${event.name} just came out. The signal recalculates as each hourly candle closes, so the call can change quickly.`
        : `${event.name} on ${eventWhen(event.time)} can move gold ${event.expectedMove}. The signal recalculates as new candles close after it.`,
    );
  }

  /* Preview: same call and evidence, no exact levels */
  const previewHeadline: Record<Recommendation, string> = {
    strong_buy: "Strong buy: the evidence lines up long",
    buy: "Buy: the evidence leans long",
    hold: headline,
    sell: "Sell: the evidence leans short",
    strong_sell: "Strong sell: the evidence lines up short",
  };
  const previewRationale = hold
    ? `The score is ${score(f.total)}, inside the ±${f.thresholds.lean.toFixed(2)} no-trade band. Sign in to see the levels the engine is watching on both sides.${eventNote}`
    : `The score is ${score(f.total)}, with ${forSide.length} of ${available.length} live inputs pointing ${isLong ? "up" : "down"}. Sign in to see the entry zone, stop and targets, and what trading at the live price would risk.${eventNote}`;
  const previewBrief: Brief = {
    stage: hold ? "split" : "preview",
    points: [
      hold
        ? bandPoint
        : { kind: "inputs-agree", score: f.total, agree: forSide.length, total: available.length, direction: f.direction },
      { kind: "sign-in", hold },
      ...eventPoint,
    ],
  };
  const previewSummary = `${trendSentence(byId)} ${macroSentence(byId, f.thresholds.neutral)} ${
    hold ? "Neither side has an edge yet." : `Sign in to see where the engine would ${isLong ? "buy" : "sell"}.`
  }`;
  const stopFlip = !hold ? flips[0] : null;

  return {
    headline,
    rationale,
    brief,
    summary,
    sections,
    flipConditions: flips,
    preview: {
      headline: previewHeadline[f.recommendation],
      rationale: previewRationale,
      brief: previewBrief,
      summary: previewSummary,
      sections: publicSections,
      flipConditions: flips
        .filter((c) => c !== stopFlip)
        .map((c) => (emaFlip && c === emaFlip.full ? emaFlip.public : c)),
    },
  };
}

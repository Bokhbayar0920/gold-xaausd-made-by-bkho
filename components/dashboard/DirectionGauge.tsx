"use client";

/**
 * The direction score as a dial: −100 (all evidence bearish for gold) on the
 * left, +100 (all bullish) on the right. The needle sits at the points after
 * the calendar discount; chips break it down by agent.
 *
 * The % is the strength of the lean on a 50–100 scale (50 + |points| / 2), not a
 * calibrated probability of price moving. The sub-line says so.
 */
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { useNow } from "@/hooks/useNow";
import { cn } from "@/lib/cn";
import type { DirectionScore } from "@/lib/types";
import { signedPts } from "./TechnicalEvidence";

const CX = 120;
const CY = 118;
const R = 96;

/** Angle in radians for a score: −100 -> π (left), 0 -> π/2 (top), +100 -> 0 (right). */
const angle = (p: number) => Math.PI / 2 - (Math.max(-100, Math.min(100, p)) / 100) * (Math.PI / 2);
const at = (p: number, r = R) => ({ x: CX + r * Math.cos(angle(p)), y: CY - r * Math.sin(angle(p)) });
/** SVG arc from score `a` to score `b` (a < b), clockwise across the top. */
function arc(a: number, b: number, r = R) {
  const s = at(a, r);
  const e = at(b, r);
  const large = Math.abs(angle(a) - angle(b)) > Math.PI ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

/** Background bands from the engine's thresholds (points): strong bearish … strong bullish. */
const bands = (lean: number, strong: number): { from: number; to: number; className: string }[] => [
  { from: -100, to: -strong, className: "stroke-bear/55" },
  { from: -strong, to: -lean, className: "stroke-bear/25" },
  { from: -lean, to: lean, className: "stroke-fg-3/30" },
  { from: lean, to: strong, className: "stroke-bull/25" },
  { from: strong, to: 100, className: "stroke-bull/55" },
];

const TONE = {
  bullish: { text: "text-bull", stroke: "stroke-bull", fill: "fill-bull", Icon: TrendingUp },
  bearish: { text: "text-bear", stroke: "stroke-bear", fill: "fill-bear", Icon: TrendingDown },
  neutral: { text: "text-fg-2", stroke: "stroke-fg-2", fill: "fill-fg-2", Icon: Minus },
} as const;

const signed = signedPts;

export function DirectionGauge({
  score,
  thresholds = { lean: 0.15, strong: 0.5 },
  className,
}: {
  score: DirectionScore;
  /** The verdict's thresholds (score.thresholds, as fractions): the bands and ticks follow them. */
  thresholds?: { lean: number; strong: number };
  className?: string;
}) {
  const lean = thresholds.lean * 100;
  const strong = thresholds.strong * 100;
  const { t } = useI18n();
  const g = t.gauge;
  const tone = TONE[score.direction];
  const label = g.label(score.direction, Math.round(score.percent));
  const p = Math.max(-100, Math.min(100, score.points));
  const needleDeg = (p / 100) * 90;
  const now = useNow(60_000);
  // null until the clock is known (no "in 0 h" flash); 0 or less once the release is out (the
  // discount lasts 30 minutes after it).
  const calendarHours =
    score.calendarEvent && now ? Math.round((Date.parse(score.calendarEvent.time) - now.getTime()) / 3_600_000) : null;

  return (
    <section
      aria-labelledby="direction-title"
      className={cn("col-span-full grid items-center gap-x-8 gap-y-3 bg-panel px-4 py-4 sm:px-5 md:grid-cols-[15rem_minmax(0,1fr)]", className)}
    >
      {/* Dial */}
      <div className="mx-auto w-full max-w-[15rem]">
        <svg
          viewBox="0 0 240 132"
          className="w-full"
          role="meter"
          aria-valuemin={-100}
          aria-valuemax={100}
          aria-valuenow={Math.round(p)}
          aria-valuetext={g.aria(label, signed(p))}
          aria-labelledby="direction-title"
        >
          {bands(lean, strong).map((b) => (
            <path key={b.from} d={arc(b.from, b.to)} className={cn("fill-none", b.className)} strokeWidth={16} />
          ))}
          {/* Thresholds: lean and strong, both sides */}
          {[-strong, -lean, lean, strong].map((v) => {
            const o = at(v, R + 10);
            const i = at(v, R - 10);
            return <line key={v} x1={i.x} y1={i.y} x2={o.x} y2={o.y} className="stroke-canvas" strokeWidth={2} />;
          })}
          {/* Filled value arc from the centre to the score */}
          {Math.abs(p) >= 1 && <path d={p > 0 ? arc(0, p, R - 20) : arc(p, 0, R - 20)} className={cn("fill-none", tone.stroke)} strokeWidth={5} strokeLinecap="round" />}
          {/* Needle */}
          <g style={{ transform: `rotate(${needleDeg}deg)`, transformOrigin: `${CX}px ${CY}px` }} className="motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-out">
            <line x1={CX} y1={CY} x2={CX} y2={CY - (R - 24)} className="stroke-fg" strokeWidth={3} strokeLinecap="round" />
          </g>
          <circle cx={CX} cy={CY} r={7} className="fill-fg" />
        </svg>
        <div className="-mt-1 flex justify-between text-2xs text-fg-3" aria-hidden>
          <span>{g.scale.bear}</span>
          <span>{g.scale.neutral}</span>
          <span>{g.scale.bull}</span>
        </div>
      </div>

      {/* Reading */}
      <div className="min-w-0 text-center md:text-left">
        <h2 id="direction-title" className="flex items-center justify-center gap-1.5 text-xs font-semibold tracking-wide text-fg-2 uppercase md:justify-start">
          {g.title}
          <InfoTip term={g.title}>{g.tip}</InfoTip>
        </h2>
        <p className={cn("mt-1 flex items-center justify-center gap-2 text-3xl leading-tight font-bold sm:text-4xl md:justify-start", tone.text)}>
          <tone.Icon aria-hidden className="size-7 shrink-0 sm:size-8" strokeWidth={2.5} />
          <span>{label}</span>
        </p>
        <p className="mt-1 text-xs text-fg-3">{g.sub(score.direction)}</p>

        <ul className="mt-3 flex flex-wrap justify-center gap-2 text-xs md:justify-start">
          <Chip value={score.technicalPoints}>{g.technical(signed(score.technicalPoints), Math.round(score.technicalMax))}</Chip>
          <Chip value={score.fundamentalPoints}>{g.fundamental(signed(score.fundamentalPoints), Math.round(score.fundamentalMax))}</Chip>
          {score.calendarDiscount > 0 && score.calendarEvent && (
            <li className="num rounded-full border border-risk/40 bg-risk/10 px-2.5 py-1 font-medium text-risk">
              {g.calendar(Math.round(score.calendarDiscount * 100), t.eventName(score.calendarEvent.name), calendarHours)}
            </li>
          )}
        </ul>
        <p className="num mt-2 text-2xs text-fg-3">
          {g.points(signed(p))}
          {score.calendarDiscount > 0 && ` · ${g.beforeDiscount(signed(score.rawPoints))}`}
        </p>
      </div>
    </section>
  );
}

function Chip({ value, children }: { value: number; children: React.ReactNode }) {
  const v = Math.round(value * 10) / 10;
  return (
    <li
      className={cn(
        "num rounded-full border px-2.5 py-1 font-medium",
        v > 0 ? "border-bull/40 bg-bull/10 text-bull" : v < 0 ? "border-bear/40 bg-bear/10 text-bear" : "border-line-strong bg-raised text-fg-2",
      )}
    >
      {children}
    </li>
  );
}

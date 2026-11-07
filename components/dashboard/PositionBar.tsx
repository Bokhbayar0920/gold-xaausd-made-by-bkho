"use client";

import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";
import { fmtLevel, fmtPrice, fmtUsd } from "@/lib/format";
import type { ScenarioResult } from "@/lib/risk";

type SegmentKind = "risk" | "reward1" | "reward2";

const SEGMENT_STYLE: Record<SegmentKind, string> = {
  risk: "bg-bear/20 text-bear",
  reward1: "bg-bull/20 text-bull",
  reward2: "bg-bull/10 text-bull",
};

/**
 * The position drawn to scale on a price axis (low to high, left to
 * right), like the long/short tool on a trading chart. A long puts risk
 * on the left and reward on the right; a short mirrors it.
 */
export function PositionBar({ result, oz }: { result: ScenarioResult; oz: number }) {
  const { t } = useI18n();
  const b = t.scenario.bar;
  const { direction, entry, stop, targets, riskPerOz, rewardPerOz } = result;

  const points =
    direction === "long"
      ? [
          { key: "stop", price: stop, label: b.stop },
          { key: "entry", price: entry, label: b.entry },
          { key: "tp1", price: targets[0], label: b.tp1 },
          { key: "tp2", price: targets[1], label: b.tp2 },
        ]
      : [
          { key: "tp2", price: targets[1], label: b.tp2 },
          { key: "tp1", price: targets[0], label: b.tp1 },
          { key: "entry", price: entry, label: b.entry },
          { key: "stop", price: stop, label: b.stop },
        ];

  const kinds: SegmentKind[] = direction === "long" ? ["risk", "reward1", "reward2"] : ["reward2", "reward1", "risk"];
  const amounts: Record<SegmentKind, string> = {
    risk: `−${fmtUsd(riskPerOz * oz)}`,
    reward1: `+${fmtUsd(rewardPerOz[0] * oz)}`,
    reward2: `+${fmtUsd(rewardPerOz[1] * oz)}`,
  };

  const min = points[0].price;
  const span = points[3].price - min;
  const pos = (p: number) => ((p - min) / span) * 100;

  return (
    <figure>
      <div className="relative">
        <div className="flex h-9 gap-0.5">
          {kinds.map((kind, i) => {
            const width = pos(points[i + 1].price) - pos(points[i].price);
            return (
              <div
                key={kind}
                className={cn("flex items-center justify-center overflow-hidden rounded-[3px]", SEGMENT_STYLE[kind])}
                style={{ width: `${width}%` }}
              >
                {/* Only label a segment when the amount fits; the metrics below always carry it. */}
                {width > 18 && <span className="num px-1 text-xs font-medium whitespace-nowrap">{amounts[kind]}</span>}
              </div>
            );
          })}
        </div>
        {/* Entry marker */}
        <div
          aria-hidden
          className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-fg"
          style={{ left: `${pos(entry)}%` }}
        />
      </div>

      <div className="relative mt-2 h-8 text-2xs" aria-hidden>
        {points.map((pt, i) => (
          <span
            key={pt.key}
            className={cn(
              "absolute top-0 whitespace-nowrap leading-tight",
              i === 0 ? "text-left" : i === 3 ? "-translate-x-full text-right" : "-translate-x-1/2 text-center",
            )}
            style={{ left: `${pos(pt.price)}%` }}
          >
            <span className={cn("block", pt.key === "entry" ? "font-semibold text-fg" : "text-fg-3")}>
              {pt.label}
            </span>
            <span className="num block text-fg-2">
              {pt.key === "entry" ? fmtPrice(pt.price) : fmtLevel(pt.price)}
            </span>
          </span>
        ))}
      </div>

      <figcaption className="sr-only">
        {direction === "long" ? "Long" : "Short"} from {fmtPrice(entry)}: stop at {fmtLevel(stop)} risks{" "}
        {amounts.risk}; target 1 at {fmtLevel(targets[0])} pays {amounts.reward1}; target 2 at{" "}
        {fmtLevel(targets[1])} pays {amounts.reward2}.
      </figcaption>
    </figure>
  );
}

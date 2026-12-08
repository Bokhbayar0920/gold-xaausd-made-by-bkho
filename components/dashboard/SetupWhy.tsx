"use client";

/**
 * "Why this decision" for the selected chart's locked setup: each rule condition the engine checked, in
 * plain words and with its measured numbers, in the order of the legend on the chart. The numbers come from
 * SetupExplain (lib/signal/live/explain.ts); nothing here is computed again or added. It describes why the
 * rules fired. It is not a forecast and the engine has no demonstrated edge.
 */
import { useI18n } from "@/components/i18n/LanguageProvider";
import { LIVE_RULES } from "@/lib/signal/live/rules";
import type { LiveSetup } from "@/lib/signal/live/types";

type Row = Pick<LiveSetup, "tf" | "direction" | "setupType" | "mtfAlignment"> & Partial<Pick<LiveSetup, "explain" | "rewardToRisk">>;

export function SetupWhy({ row }: { row: Row }) {
  const { t } = useI18n();
  const a = t.analysis;
  const ex = row.explain;
  if (!ex || row.direction === "WAIT" || !row.setupType) return null;
  const dir = row.direction;
  const m = ex.metrics;

  // The bias chart's second pivots tell the structure the engine read: HH + HL, LH + LL, or mixed.
  const tag = (kind: "pivot-high" | "pivot-low") => ex.marks.filter((k) => k.kind === kind)[1]?.tag ?? null;
  const [hi, lo] = [tag("pivot-high"), tag("pivot-low")];
  const structure = hi === "HH" && lo === "HL" ? a.structure.up : hi === "LH" && lo === "LL" ? a.structure.down : a.structure.mixed;

  const level = ex.shapes.find((s) => s.role === "swept-level")?.points[0]?.price;
  const extreme = ex.marks.find((k) => k.kind === "sweep")?.price;
  const trigger =
    row.setupType === "trend-pullback" && m.pullbackPct !== null
      ? a.pullback(dir, m.pullbackPct)
      : row.setupType === "compression-breakout" && m.boxAtr !== null
        ? a.box(dir, LIVE_RULES.boxBars, m.boxAtr)
        : row.setupType === "liquidity-sweep" && level !== undefined && extreme !== undefined
          ? a.sweep(dir, level, extreme)
          : null;

  const agrees = row.mtfAlignment.ltfTrend === (dir === "BUY" ? "up" : "down");
  const steps: { key: keyof typeof a.steps; text: string }[] = [
    { key: "bias", text: a.bias(row.mtfAlignment.htf, dir, row.mtfAlignment.htfAdx, structure) },
    ...(trigger ? [{ key: "trigger" as const, text: trigger }] : []),
    { key: "trend", text: a.trend(row.tf, agrees) },
    ...(row.rewardToRisk != null && m.atr > 0 ? [{ key: "risk" as const, text: a.risk(m.stopBuffer, m.risk, m.risk / m.atr, row.rewardToRisk) }] : []),
    { key: "guards", text: a.guards },
  ];

  return (
    <section aria-label={a.title} className="mt-3 border-t border-line pt-3">
      <h3 className="text-xs font-semibold text-fg-2">{a.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-fg-3">{a.intro}</p>
      <ol className="mt-2 space-y-2 text-xs text-fg-2">
        {steps.map((s, n) => (
          <li key={s.key} className="flex gap-2">
            <span aria-hidden className="num mt-px flex size-4 shrink-0 items-center justify-center rounded-full border border-line-strong text-[10px] text-fg-3">{n + 1}</span>
            <span>
              <span className="font-semibold text-fg">{a.steps[s.key]}. </span>
              {s.text}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] leading-relaxed text-fg-3">{a.notUsed}</p>
    </section>
  );
}

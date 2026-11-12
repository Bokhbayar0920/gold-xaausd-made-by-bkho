/** Number and time formatting shared across the dashboard. */

const priceFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const levelFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

/** 4062.97 -> "4,062.97" */
export const fmtPrice = (n: number) => priceFmt.format(n);

/** 4030 -> "4,030", 4037.5 -> "4,037.5" (for levels that are round numbers) */
export const fmtLevel = (n: number) => levelFmt.format(n);

/** Uses a true minus sign so signed numbers line up with plus signs. */
export const fmtSigned = (n: number, digits = 2) =>
  `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(digits)}`;

export const fmtPct = (n: number, digits = 2) => `${fmtSigned(n, digits)}%`;

export const fmtUsd = (n: number) => usdFmt.format(n).replace("-", "−");

export const fmtRatio = (n: number) => `${n.toFixed(2)} : 1`;

export const fmtR = (n: number) => `${fmtSigned(n, 2)}R`;

/** "09:42 UTC" */
/** "14:52 UTC (22:52 МН)": UTC and Ulaanbaatar time (UTC+8, no daylight saving). */
export const fmtUtcTime = (iso: string) => {
  const d = new Date(iso);
  const hm = (x: Date) => `${String(x.getUTCHours()).padStart(2, "0")}:${String(x.getUTCMinutes()).padStart(2, "0")}`;
  return `${hm(d)} UTC (${hm(new Date(d.getTime() + 8 * 3600_000))} МН)`;
};

/** 27d 23h / 3h 12m / 12m / 45s */
export const fmtDuration = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total >= 48 * 3600) return `${Math.floor(total / 86400)}d ${Math.floor((total % 86400) / 3600)}h`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${total}s`;
};

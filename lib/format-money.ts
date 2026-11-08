/** Money in the MT5 account's currency, for the trading desk. */

type Format = (n: number) => string;
const cache = new Map<string, Format>();

function formatter(currency: string): Format {
  let f = cache.get(currency);
  if (!f) {
    try {
      const nf = new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
      f = (n) => nf.format(n);
    } catch {
      // Not an ISO code (some brokers report odd ones): plain number plus the code.
      const plain = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      f = (n) => `${plain.format(n)} ${currency}`;
    }
    cache.set(currency, f);
  }
  return f;
}

/** 1234.5 -> "$1,234.50"; with `signed`, "+$1,234.50" / "−$12.00" (true minus sign). */
export function fmtMoney(n: number, currency: string, signed = false): string {
  const body = formatter(currency)(Math.abs(n));
  if (signed) return `${n > 0 ? "+" : n < 0 ? "−" : ""}${body}`;
  return n < 0 ? `−${body}` : body;
}

/** Profit/loss tone: green above zero, red below, muted at zero. */
export const pnlTone = (n: number) => (n > 0 ? "text-bull" : n < 0 ? "text-bear" : "text-fg-2");

/** "2026-11-08 13:39 UTC": numeric, so it reads the same in every language. */
export function fmtUtcStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

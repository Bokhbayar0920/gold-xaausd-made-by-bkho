/**
 * The two plans' prices and checkout links. Client-safe (read by the pricing page).
 *
 * Prices default to the values below and can be changed without a code change through
 * NEXT_PUBLIC_PREMIUM_PRICE_MONTHLY / NEXT_PUBLIC_PREMIUM_PRICE_ANNUAL (US dollars). Checkout links
 * (e.g. a payment provider's hosted checkout) come from NEXT_PUBLIC_PREMIUM_CHECKOUT_URL_MONTHLY /
 * NEXT_PUBLIC_PREMIUM_CHECKOUT_URL_ANNUAL; without them the Premium button says checkout isn't open
 * yet, and Premium is granted in /admin. Whatever the checkout, the payment webhook must set the
 * account's app_metadata.plan to "premium" (lib/server/tier.ts reads it).
 */

const price = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const link = (raw: string | undefined) => (raw && /^https:\/\/\S+$/.test(raw.trim()) ? raw.trim() : null);

export type Billing = "monthly" | "annual";

export const PREMIUM_PRICE = {
  /** US dollars per month, billed monthly. */
  monthly: price(process.env.NEXT_PUBLIC_PREMIUM_PRICE_MONTHLY, 29),
  /** US dollars per year, billed yearly. */
  annual: price(process.env.NEXT_PUBLIC_PREMIUM_PRICE_ANNUAL, 290),
} as const;

export const CHECKOUT_URL: Record<Billing, string | null> = {
  monthly: link(process.env.NEXT_PUBLIC_PREMIUM_CHECKOUT_URL_MONTHLY),
  annual: link(process.env.NEXT_PUBLIC_PREMIUM_CHECKOUT_URL_ANNUAL),
};

/** The annual plan's discount against twelve monthly payments, in whole percent (0 when there's none). */
export const ANNUAL_SAVINGS_PCT = Math.max(0, Math.round((1 - PREMIUM_PRICE.annual / (PREMIUM_PRICE.monthly * 12)) * 100));

export const fmtPrice = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

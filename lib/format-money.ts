/** Profit/loss tone: green above zero, red below, muted at zero. */
export const pnlTone = (n: number) => (n > 0 ? "text-bull" : n < 0 ? "text-bear" : "text-fg-2");

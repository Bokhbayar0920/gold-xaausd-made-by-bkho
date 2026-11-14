"use client";

import { ArrowLeft, Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AccountButton } from "@/components/auth/AccountButton";
import { useAuth } from "@/components/auth/AuthProvider";
import { LanguageToggle } from "@/components/i18n/LanguageToggle";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { RiskDisclaimer } from "@/components/legal/RiskDisclaimer";
import { cn } from "@/lib/cn";
import type { TierResponse } from "@/lib/market-api";
import type { PlanTier } from "@/lib/tier/access";
import { ANNUAL_SAVINGS_PCT, CHECKOUT_URL, PREMIUM_PRICE, fmtPrice, type Billing } from "@/lib/tier/pricing";

/** The caller's plan from the server (null until known, or when it can't be read). */
function useMyTier(): PlanTier | null {
  const { getAccessToken, userId, status } = useAuth();
  const [tier, setTier] = useState<PlanTier | null>(null);
  useEffect(() => {
    if (status === "loading") return;
    let cancelled = false;
    (async () => {
      try {
        const token = await getAccessToken();
        const res = await fetch("/api/tier", { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
        const body = (await res.json()) as TierResponse;
        if (!cancelled && res.ok) setTier(body.tier);
      } catch {
        if (!cancelled) setTier(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getAccessToken, userId, status]);
  return tier;
}

/**
 * Free vs Premium: two plans only, a monthly / annual switch for Premium, the feature comparison,
 * and the risk notice. Copy frames Gold Desk as an analytics tool, never as advice.
 */
export function PricingPage() {
  const { t } = useI18n();
  const p = t.plans;
  const { status, openAuth } = useAuth();
  const myTier = useMyTier();
  const [billing, setBilling] = useState<Billing>("annual");
  const signedIn = status === "signed-in";
  const checkout = CHECKOUT_URL[billing];
  const premiumPrice = billing === "monthly" ? PREMIUM_PRICE.monthly : PREMIUM_PRICE.annual;

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-fg-2 hover:text-fg">
          <ArrowLeft aria-hidden className="size-4" />
          {p.back}
        </Link>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <AccountButton />
        </div>
      </header>

      <section className="mt-8 text-center">
        <h1 className="text-3xl font-extrabold tracking-[-0.03em] text-fg sm:text-4xl" style={{ fontStretch: "115%" }}>
          {p.title}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-fg-2">{p.subtitle}</p>

        <div role="group" aria-label={`${p.monthly} / ${p.annual}`} className="mt-6 inline-flex items-center gap-1 rounded-lg border border-line bg-panel p-1">
          {(["monthly", "annual"] as const).map((b) => (
            <button
              key={b}
              type="button"
              aria-pressed={billing === b}
              onClick={() => setBilling(b)}
              className={cn(
                "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
                billing === b ? "bg-raised font-semibold text-fg" : "text-fg-3 hover:text-fg-2",
              )}
            >
              {b === "monthly" ? p.monthly : p.annual}
              {b === "annual" && ANNUAL_SAVINGS_PCT > 0 && (
                <span className="rounded bg-bull/15 px-1.5 py-0.5 text-2xs font-semibold text-bull">{p.save(ANNUAL_SAVINGS_PCT)}</span>
              )}
            </button>
          ))}
        </div>
      </section>

      <section aria-label={p.compareTitle} className="mt-8 grid gap-4 md:grid-cols-2">
        {/* Free */}
        <article className="flex flex-col rounded-xl border border-line bg-panel p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-fg">{p.freeName}</h2>
            {myTier === "free" && signedIn && <span className="rounded border border-line-strong px-1.5 py-0.5 text-2xs text-fg-2">{p.yourPlan}</span>}
          </div>
          <p className="mt-1 text-sm text-fg-3">{p.freeTagline}</p>
          <p className="num mt-5 text-4xl font-semibold text-fg">$0</p>
          <ul className="mt-5 flex-1 space-y-2 text-sm text-fg-2">
            {p.rows.map((r) => (
              <li key={r.label} className="flex items-start gap-2">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-3" />
                <span>
                  <span className="text-fg-3">{r.label}: </span>
                  {r.free}
                </span>
              </li>
            ))}
          </ul>
          {signedIn ? (
            <Link href="/" className="mt-6 rounded-md border border-line-strong py-2 text-center text-sm text-fg-2 hover:text-fg">
              {p.openDashboard}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => openAuth("sign-up")}
              disabled={status === "disabled"}
              className="mt-6 rounded-md border border-line-strong py-2 text-sm text-fg-2 hover:text-fg disabled:opacity-60"
            >
              {p.createFree}
            </button>
          )}
        </article>

        {/* Premium */}
        <article className="flex flex-col rounded-xl border border-info/40 bg-panel p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-fg">{p.premiumName}</h2>
            {myTier === "premium" && <span className="rounded border border-info/40 px-1.5 py-0.5 text-2xs text-info">{p.yourPlan}</span>}
          </div>
          <p className="mt-1 text-sm text-fg-3">{p.premiumTagline}</p>
          <p className="mt-5 flex items-baseline gap-1.5">
            <span className="num text-4xl font-semibold text-fg">{fmtPrice(premiumPrice)}</span>
            <span className="text-sm text-fg-3">{billing === "monthly" ? p.perMonth : p.perYear}</span>
          </p>
          {billing === "annual" && (
            <p className="mt-1 text-xs text-fg-3">{p.annualEquivalent(fmtPrice(Math.round((PREMIUM_PRICE.annual / 12) * 100) / 100))}</p>
          )}
          <ul className="mt-5 flex-1 space-y-2 text-sm text-fg">
            {p.rows.map((r) => (
              <li key={r.label} className="flex items-start gap-2">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-bull" />
                <span>
                  <span className="text-fg-3">{r.label}: </span>
                  {r.premium}
                </span>
              </li>
            ))}
          </ul>
          {myTier === "premium" ? (
            <Link href="/" className="mt-6 rounded-md bg-fg py-2 text-center text-sm font-semibold text-canvas hover:bg-fg/90">
              {p.openDashboard}
            </Link>
          ) : checkout ? (
            <a href={checkout} rel="noopener" className="mt-6 rounded-md bg-fg py-2 text-center text-sm font-semibold text-canvas hover:bg-fg/90">
              {p.getPremium}
            </a>
          ) : (
            <div className="mt-6">
              <button type="button" disabled className="w-full rounded-md bg-fg/60 py-2 text-sm font-semibold text-canvas">
                {p.checkoutSoon}
              </button>
              <p className="mt-2 text-xs text-fg-3">{p.checkoutSoonNote}</p>
            </div>
          )}
        </article>
      </section>

      <section aria-labelledby="compare-title" className="mt-10">
        <h2 id="compare-title" className="text-base font-semibold text-fg">
          {p.compareTitle}
        </h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-panel">
              <tr className="text-left text-xs text-fg-3">
                <th scope="col" className="px-4 py-2.5 font-normal">{p.feature}</th>
                <th scope="col" className="px-4 py-2.5 font-normal">{p.freeName}</th>
                <th scope="col" className="px-4 py-2.5 font-semibold text-info">{p.premiumName}</th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((r) => (
                <tr key={r.label} className="border-t border-line">
                  <th scope="row" className="px-4 py-2.5 text-left font-medium text-fg">{r.label}</th>
                  <td className="px-4 py-2.5 text-fg-2">{r.free}</td>
                  <td className="px-4 py-2.5 text-fg">{r.premium}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-prose text-xs leading-relaxed text-fg-3">{p.sameEngine}</p>
      </section>

      <RiskDisclaimer className="mt-10" />
    </main>
  );
}

import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { CONTACT_EMAIL, SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms of use | Gold Desk",
  description: "The terms for using Gold Desk, an automated XAU/USD technical analytics tool. Not financial advice.",
  alternates: { canonical: `${SITE_URL}/terms` },
};

export default function Page() {
  return (
    <LegalPage title="Terms of use" updated="14 November 2026">
      <p>
        These terms cover your use of Gold Desk at {SITE_URL} (the &quot;service&quot;). By using the service you agree to them. If you
        don&apos;t agree, please don&apos;t use it.
      </p>

      <h2>1. What Gold Desk is, and isn&apos;t</h2>
      <p>
        Gold Desk is an automated technical market-structure and price-action analytics tool for XAU/USD (gold). Its setups, levels,
        scores, scenarios, alerts and track record are produced mechanically by software from market data. They are general information,
        not personalized financial, investment, tax or legal advice, and not a recommendation or solicitation to buy or sell any
        instrument. Gold Desk doesn&apos;t know your finances or objectives, doesn&apos;t place trades, and doesn&apos;t manage money.
      </p>

      <h2>2. Risk</h2>
      <ul>
        <li>Trading XAUUSD, especially with leverage, carries substantial risk. You can lose more than your deposit.</li>
        <li>
          Past results, including the public track record, do not guarantee future results. The track record scores setups mechanically on
          the published levels; your own fills, spreads, slippage and timing will differ.
        </li>
        <li>Any decision to trade, and its outcome, is yours alone.</li>
      </ul>

      <h2>3. Your responsibilities</h2>
      <ul>
        <li>You are responsible for deciding whether trading is appropriate for you and for complying with the financial laws and regulations of your country.</li>
        <li>Keep your account credentials safe. You are responsible for activity under your account.</li>
        <li>
          Don&apos;t misuse the service: no scraping or automated bulk access, no attempts to get around access controls, rate limits or
          plan restrictions, no reselling or redistributing Premium content, and no interference with the service or other users.
        </li>
      </ul>

      <h2>4. Plans</h2>
      <p>
        The Free plan shows setups with a delay and reveals their levels after they close or 45 minutes pass; the lifetime track record is
        public. Premium shows setups in real time with alerts. Plan features are described on the <a href="/pricing" className="underline">plans page</a>. Paid
        subscriptions, when offered, are billed through the checkout provider shown at purchase, under the terms shown there.
      </p>

      <h2>5. Availability and data</h2>
      <p>
        Market data comes from third parties (the broker&apos;s MT5 feed, with delayed backup data from Yahoo Finance) and may be late,
        interrupted or wrong. Alerts may be delayed or not delivered (they depend on Telegram, Firebase and your device). The service is
        provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any kind, and may change, pause or end at any time.
      </p>

      <h2>6. Liability</h2>
      <p>
        To the extent the law allows, Gold Desk and its operator are not liable for trading losses or for any indirect, incidental or
        consequential damages arising from use of the service or reliance on its output.
      </p>

      <h2>7. Accounts and changes</h2>
      <p>
        We may suspend accounts that break these terms. We may update these terms; the date above shows the latest version, and continued
        use means you accept it.
      </p>

      <h2>8. Contact</h2>
      <p>
        {CONTACT_EMAIL ? (
          <>
            Questions about these terms: <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>.
          </>
        ) : (
          <>Questions about these terms: contact the site operator through the contact channel published on this site.</>
        )}
      </p>
    </LegalPage>
  );
}

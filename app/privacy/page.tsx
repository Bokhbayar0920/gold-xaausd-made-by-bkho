import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";
import { CONTACT_EMAIL, SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy policy | Gold Desk",
  description: "What Gold Desk stores about you, why, who processes it, and how to have it removed.",
  alternates: { canonical: `${SITE_URL}/privacy` },
};

export default function Page() {
  return (
    <LegalPage title="Privacy policy" updated="14 November 2026">
      <p>
        This policy explains what Gold Desk ({SITE_URL}) stores about you and why. We collect only what the service needs, we don&apos;t
        sell personal data, and the site uses no advertising or analytics trackers.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>
          <strong>Account:</strong> your email address and a password (handled by Supabase Auth; we never see the password itself), your
          account id, when you signed up, and your plan (Free or Premium).
        </li>
        <li>
          <strong>Alert settings (Premium):</strong> whether alerts are on, your language, your linked Telegram chat id and username, and
          the push-notification token and browser description of each device you enable.
        </li>
        <li>
          <strong>Saved trades:</strong> the side, entry, stop, target and size of trades you choose to save for price alerts.
        </li>
        <li>
          <strong>On your device only:</strong> your language, trading mode, strategy and the account balance and risk % you type into the
          position sizer. When you&apos;re signed in, the balance and risk % are sent with each signal request to size the position and are
          not stored on our side.
        </li>
        <li>
          <strong>Technical logs:</strong> our hosting provider records requests (including IP addresses) for operation and security. Rate
          limiting keeps IP addresses in memory for about a minute.
        </li>
      </ul>

      <h2>Why</h2>
      <p>
        To provide the service: sign-in, applying your plan, sending the alerts you switch on, watching your saved trades, and protecting
        the service from abuse. We don&apos;t use your data for advertising or profiling.
      </p>

      <h2>Who processes it</h2>
      <ul>
        <li>Supabase (authentication and database)</li>
        <li>Vercel (hosting and request logs)</li>
        <li>Google Firebase Cloud Messaging (push notifications, if you enable them)</li>
        <li>Telegram (alert messages, if you link a chat)</li>
        <li>
          The live-price stream your browser connects to (Finnhub, through our Cloudflare relay when configured), which sees your IP address
          like any website you connect to
        </li>
        <li>Payment provider (if you buy Premium once checkout is offered), under its own privacy policy</li>
      </ul>

      <h2>Your choices</h2>
      <ul>
        <li>Switch alerts off, unlink Telegram, or remove a device at any time in the alert settings.</li>
        <li>Close saved trades from the dashboard.</li>
        <li>Clear the on-device settings by clearing this site&apos;s data in your browser.</li>
        <li>
          Ask for a copy of your data or for your account and its data to be deleted
          {CONTACT_EMAIL ? (
            <>
              {" "}by writing to <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>.
            </>
          ) : (
            <> through the contact channel published on this site.</>
          )}
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        Data travels over HTTPS. Database tables are closed to the browser and reached only through the server, which checks your session
        and plan on every request. Secrets stay on the server.
      </p>

      <h2>Changes</h2>
      <p>We may update this policy; the date above shows the latest version.</p>
    </LegalPage>
  );
}

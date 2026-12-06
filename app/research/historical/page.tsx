import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HistoricalReplay } from "@/components/research/HistoricalReplay";
import { historicalCase } from "@/lib/historical-case";

export const metadata: Metadata = {
  title: "Historical research | Gold Desk",
  description: "A guarded, educational XAUUSD context replay from December 2019.",
};

export default function Page() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:py-12">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-fg-2 hover:text-fg"><ArrowLeft aria-hidden className="size-4" />Back to Gold Desk</Link>
      <header className="mt-7 border-b border-line pb-7">
        <p className="text-2xs font-semibold uppercase tracking-widest text-info">Historical research · Educational replay</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">XAUUSD · December 2019 context</h1>
        <p className="mt-3 text-sm text-fg-2">Step through a fixed development-period window. The clock marks each completed H1 candle in UTC. This page is separate from live analytics and alerts.</p>
        <p className="mt-2 text-xs text-fg-3">Based on the {historicalCase.report}; source observations appear only when their conservative availability boundary has passed.</p>
      </header>

      <HistoricalReplay />

      <section aria-labelledby="missing-heading" className="mt-3 bg-panel p-5">
        <h2 id="missing-heading" className="text-lg font-semibold">Evidence gaps across this case</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-fg-2">{historicalCase.missing.map((item) => <li key={item}><strong className="text-fg">Missing:</strong> {item}</li>)}</ul>
        <p className="mt-4 text-xs text-fg-3">ALFRED first-release files provide dates without exact release times or timezones; the replay uses next-day 12:00 UTC. CFTC archive pages show update dates, with revision uncertainty. Observation periods and public availability remain separate.</p>
      </section>
      <p className="mt-6 text-xs leading-relaxed text-fg-3">These measurements cover different periods and instruments. They do not establish an intraday cause, forecast, or trading action. The affected reserve was exposed during earlier research and is no longer pristine; no sealed values were used in this case. Educational research only.</p>
    </main>
  );
}

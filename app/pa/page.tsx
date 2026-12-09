import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PaMonitorView } from "@/components/pa/PaMonitorView";

export const metadata: Metadata = {
  title: "R003 price-action monitor | Gold Desk",
  description: "A frozen XAUUSD price-action monitor (owner only). Untested; no orders.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-fg-2 hover:text-fg"><ArrowLeft aria-hidden className="size-4" />Back to Gold Desk</Link>
      <header className="mt-7 border-b border-line pb-6">
        <p className="text-2xs font-semibold uppercase tracking-widest text-info">R003 · XAUUSD_HIGH_PROB_PA_FROZEN · monitor only</p>
        <h1 className="mt-2 text-2xl font-medium tracking-tight text-fg sm:text-3xl">Price-action monitor</h1>
      </header>
      <div className="mt-6"><PaMonitorView /></div>
    </main>
  );
}

import { ArrowLeft } from "lucide-react";
import Link from "next/link";

/** Shared frame for /terms and /privacy: a readable column, back link, last-updated date. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-fg-2 hover:text-fg">
        <ArrowLeft aria-hidden className="size-4" />
        Back to Gold Desk
      </Link>
      <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.03em] text-fg">{title}</h1>
      <p className="mt-2 text-xs text-fg-3">Last updated {updated}</p>
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-fg-2 [&_h2]:mt-8 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-fg [&_li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5">
        {children}
      </div>
      <nav aria-label="Legal" className="mt-12 flex gap-4 border-t border-line pt-4 text-xs text-fg-3">
        <Link href="/terms" className="hover:text-fg">Terms of use</Link>
        <Link href="/privacy" className="hover:text-fg">Privacy policy</Link>
        <Link href="/pricing" className="hover:text-fg">Plans</Link>
      </nav>
    </main>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { TEXT } from "@/lib/deep-terminal-text";

const SECTIONS: { id: string; key: "terminal" | "analyses" | "conflicts" | "missing" | "sources" | "evidence" | "census" | "method" }[] = [
  { id: "terminal", key: "terminal" },
  { id: "deep-overview", key: "analyses" },
  { id: "deep-conflicts", key: "conflicts" },
  { id: "deep-missing", key: "missing" },
  { id: "deep-sources", key: "sources" },
  { id: "deep-prior", key: "evidence" },
  { id: "deep-census", key: "census" },
  { id: "deep-method", key: "method" },
];

/** Floating section navigation for /research/deep. In-page jumps only. */
export function FloatingNav() {
  const { lang } = useI18n();
  const tx = TEXT[lang];
  const [active, setActive] = useState("terminal");
  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => Boolean(e));
    if (!els.length) return;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id);
    }, { rootMargin: "-20% 0px -65% 0px" });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
  const go = (id: string) => (e: React.MouseEvent) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
    setActive(id);
  };
  return (
    <nav className="dr-fnav" aria-label={tx.nav.label}>
      <ul>
        {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} onClick={go(s.id)} aria-current={active === s.id ? "true" : undefined}>{tx.nav[s.key]}</a></li>)}
      </ul>
    </nav>
  );
}

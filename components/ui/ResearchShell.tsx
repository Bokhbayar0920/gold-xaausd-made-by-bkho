"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BookOpen, LayoutDashboard, Microscope, Orbit } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { ParticleSphere } from "./ParticleSphere";

export function ResearchShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { lang, t } = useI18n();
  const mn = lang === "mn";
  const [paused, setPaused] = useState(false);
  return <div className="research-shell">
    <a className="skip-content" href="#app-content">{mn ? "Агуулга руу очих" : "Skip to content"}</a>
    <aside className="terminal-rail">
      <Link href="/" className="rail-brand" aria-label="Gold Desk"><Orbit aria-hidden size={23} /><span>GD</span></Link>
      <nav aria-label={t.nav.label}>
        <Link href="/" aria-current={path === "/" ? "page" : undefined}><LayoutDashboard aria-hidden size={19} /><span>{t.nav.categories.dashboard}</span></Link>
        <Link href="/research/historical" aria-current={path.startsWith("/research/historical") ? "page" : undefined}><BookOpen aria-hidden size={19} /><span>{mn ? "Түүхэн судалгаа" : "Historical research"}</span></Link>
        <Link href="/research/deep" aria-current={path.startsWith("/research/deep") ? "page" : undefined}><Microscope aria-hidden size={19} /><span>{mn ? "Гүнзгий шинжилгээ" : "Deep research"}</span></Link>
      </nav>
      <span className="rail-foot">GOLD DESK</span>
    </aside>
    <div className="terminal-workspace">
      <header className="terminal-intro">
        <div className="terminal-intro-copy">
          <p className="terminal-eyebrow">GOLD DESK <span>/</span> {mn ? "СУДАЛГААНЫ ОРЧИН" : "RESEARCH WORKSPACE"}</p>
          <p className="terminal-title">{mn ? "Баримтыг судал. Тодорхойгүйг тань." : "Explore evidence. Understand uncertainty."}</p>
          <p className="terminal-subtitle">{mn ? "Эх сурвалж, түүхэн нөхцөл ба сургалтын судалгаа." : "Source attribution, historical context, and educational research."}</p>
          <p className="sphere-caption">{mn ? "Бөмбөлөг нь зөвхөн чимэглэл · AI ажиллагааны үзүүлэлт биш" : "Decorative particle study · does not represent AI activity"}</p>
          <button type="button" className="sphere-motion-control" aria-pressed={paused} onClick={() => setPaused((value) => !value)}>{mn ? (paused ? "Чимэглэлийн хөдөлгөөнийг үргэлжлүүлэх" : "Чимэглэлийн хөдөлгөөнийг зогсоох") : (paused ? "Resume decoration" : "Pause decoration")}</button>
        </div>
        <ParticleSphere paused={paused} />
      </header>
      <div key={path} id="app-content" tabIndex={-1} className="terminal-content">{children}</div>
    </div>
  </div>;
}

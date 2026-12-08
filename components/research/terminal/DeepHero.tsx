"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";

const T = {
  en: {
    back: "Back to Gold Desk",
    eyebrow: "Deep Research Analysis · Historical · Descriptive only",
    title: "XAUUSD research terminal · eight analyses at a fixed historical time",
    lede: "Explore the measured values in 3D or 2D, then read each of the eight analyses with its source, what is missing and where the evidence conflicts. The page is separate from live analytics and alerts.",
    scope: (cut: string) => `Only the development period, up to ${cut}, is used; the sealed reserve is not read. Nothing here is a forecast, a signal or a measure of performance.`,
    foot: "These are descriptions of past data, produced by formulas whose readings carry no tested evidence of predicting anything. Missing and withheld items are shown as such and are never estimated. The analysis panels below quote the report in English. Educational research only; not financial advice.",
    notice: "Report notice (as written)",
  },
  mn: {
    back: "Gold Desk руу буцах",
    eyebrow: "Гүнзгий судалгааны шинжилгээ · Түүхэн · Зөвхөн тайлбарлах",
    title: "XAUUSD судалгааны терминал · тогтсон түүхэн цаг дахь найман шинжилгээ",
    lede: "Хэмжсэн утгуудыг 3D эсвэл 2D-ээр судлаад, найман шинжилгээ тус бүрийг эх сурвалж, дутуу мэдээлэл, зөрчилтэй нотолгооны хамт уншаарай. Энэ хуудас live шинжилгээ, мэдэгдлээс тусдаа.",
    scope: (cut: string) => `Зөвхөн хөгжүүлэлтийн хугацаа (${cut} хүртэл) ашиглагдана; битүүмжилсэн нөөц хэсгийг уншаагүй. Энд байгаа зүйл урьдчилсан таамаг, дохио, гүйцэтгэлийн хэмжүүр биш.`,
    foot: "Эдгээр нь өнгөрсөн өгөгдлийн тайлбар бөгөөд томьёоны заалт ямар нэг зүйлийг таамаглана гэсэн туршсан нотолгоо байхгүй. Дутуу болон хязгаарласан зүйлсийг тэр чигээр нь харуулж, хэзээ ч тооцоолж нөхөхгүй. Доорх шинжилгээний самбарууд тайланг англиар иш татна. Зөвхөн боловсролын судалгаа; санхүүгийн зөвлөгөө биш.",
    notice: "Тайлангийн мэдэгдэл (эх хэлээр)",
  },
} as const;

export function DeepHero({ cut, notice, provenance }: { cut: string; notice: string; provenance: string }) {
  const { lang } = useI18n();
  const t = T[lang];
  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-fg-2 hover:text-fg"><ArrowLeft aria-hidden className="size-4" />{t.back}</Link>
      <header className="dr-hero">
        <p className="dr-eyebrow">{t.eyebrow}</p>
        <h1 className="mt-2 font-medium text-fg">{t.title}</h1>
        <p className="dr-lede mt-3 text-sm leading-relaxed text-fg-2">{t.lede}</p>
        <p className="mt-2 text-xs leading-relaxed text-fg-3">{t.scope(cut)}</p>
        <details className="mt-2 text-xs text-fg-3"><summary className="min-h-8 cursor-pointer">{t.notice}</summary><p className="mt-1 leading-relaxed">{notice} {provenance}.</p></details>
      </header>
    </>
  );
}

export function DeepFooter() {
  const { lang } = useI18n();
  return <p className="mt-6 text-xs leading-relaxed text-fg-3">{T[lang].foot}</p>;
}

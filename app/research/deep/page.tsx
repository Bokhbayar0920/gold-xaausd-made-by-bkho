import type { Metadata } from "next";
import { DeepResearch } from "@/components/research/DeepResearch";
import { DeepFooter, DeepHero } from "@/components/research/terminal/DeepHero";
import { FloatingNav } from "@/components/research/terminal/FloatingNav";
import { ResearchTerminal } from "@/components/research/terminal/ResearchTerminal";
import { deepResearchData } from "@/lib/deep-research-data";
import { parseAnchorIndex } from "@/lib/deep-research-view";
import { getViz } from "@/lib/deep-viz-server";
import "./deep-terminal.css";

export const metadata: Metadata = {
  title: "Deep Research Terminal | Gold Desk",
  description: "A 3D and 2D research terminal over eight descriptive XAUUSD analyses at fixed historical times, with their sources, missing information and conflicting evidence.",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const index = parseAnchorIndex((await searchParams).asof, deepResearchData);
  const data = deepResearchData;
  return (
    <main className="dr-page mx-auto max-w-6xl px-4 py-8 sm:py-12">
      <DeepHero cut={data.meta.cutUtc.slice(0, 10)} notice={data.meta.notice} provenance={data.meta.provenance} />
      <ResearchTerminal viz={getViz()} anchorIndex={index} />
      <DeepResearch data={data} index={index} />
      <DeepFooter />
      <FloatingNav />
    </main>
  );
}

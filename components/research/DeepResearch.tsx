import Link from "next/link";
import { Panel } from "@/components/ui/Panel";
import { Badge, L, Lbl, RegistryBadge, RegistryCounts, Summary, Val } from "@/components/research/terminal/L";
import { cn } from "@/lib/cn";
import type { DeepAnchor, DeepResearchData } from "@/lib/deep-research-types";
import type { PanelKey } from "@/lib/deep-panel-text";
import {
  MODULES,
  censusRows, conflictsView, day, fundamentalView, integrityRows, intermarketBlocks, knowledgeConflictsFor, microstructureTable,
  missingView, moduleSummary, orderedAnchors, quantitativeView, regimeTable, sentimentView, technicalTable, utc, volumeTable,
  type ModuleKey, type SimpleView, type TfTable,
} from "@/lib/deep-research-view";

/*
 * The fixed words of this page are bilingual (<L>, lib/deep-panel-text.ts).
 * Everything that comes out of the committed report (measure names, values,
 * quotes, missing-reasons, caveats) is shown exactly as written there, in English.
 */

const box = "border border-line bg-raised p-4";
const h3 = "text-sm font-semibold text-fg";
const small = "text-xs text-fg-3";

function Sources({ list }: { list: { id: string; registryStatus: string }[] }) {
  return (
    <div className="mt-4">
      <h4 className="text-2xs font-semibold uppercase tracking-widest text-fg-3"><L k="sources" /></h4>
      {list.length === 0 ? <p className={cn("mt-1", small)}><L k="noSource" /></p> : (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-fg-2">{list.map((s) => <li key={s.id} className="flex items-center gap-2"><code className="num text-fg">{s.id}</code><RegistryBadge status={s.registryStatus} /></li>)}</ul>
      )}
    </div>
  );
}
function Missing({ items }: { items: string[] }) {
  return (
    <div className="mt-4">
      <h4 className="text-2xs font-semibold uppercase tracking-widest text-risk"><L k="missing" /></h4>
      {items.length === 0 ? <p className={cn("mt-1", small)}><L k="missingNone" /></p> : <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-fg-2">{items.map((m, i) => <li key={`${i}-${m}`}>{m}</li>)}</ul>}
    </div>
  );
}
function Caveats({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4">
      <h4 className="text-2xs font-semibold uppercase tracking-widest text-fg-3"><L k="caveats" /></h4>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-fg-3">{items.map((c, i) => <li key={`${i}-${c}`}>{c}</li>)}</ul>
    </div>
  );
}

function StatusLine({ mod, a }: { mod: ModuleKey; a: DeepAnchor }) {
  const s = moduleSummary(a, mod);
  return <span className="text-xs text-fg-3"><Summary counts={s.counts} total={s.total} perTimeframe={s.perTimeframe} /></span>;
}

function TfTableView({ table, caption }: { table: TfTable; caption: PanelKey }) {
  return (
    <>
      <div className="overflow-x-auto border border-line bg-raised">
        <table className="w-full min-w-[640px] border-collapse text-left text-xs">
          <caption className="sr-only"><L k={caption} /></caption>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="px-3 py-2 font-semibold text-fg-3"><L k="measure" /></th>
              {table.columns.map((tf) => <th key={tf} scope="col" className="px-3 py-2 font-semibold text-fg"><span>{tf}</span> <Badge status={table.statuses[tf] ?? "missing"} /></th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {table.rows.map((r) => (
              <tr key={r.label}>
                <th scope="row" className="px-3 py-2 font-normal text-fg-2"><Lbl text={r.label} /></th>
                {r.cells.map((c, i) => <td key={i} className={cn("num px-3 py-2", c.absent ? "text-fg-3" : "text-fg")}><Val text={c.text} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Missing items={[...new Set(table.notes.map((x) => x.text))].map((text) => `${text} [${table.notes.filter((x) => x.text === text).map((x) => x.tf).join(", ")}]`)} />
      <Caveats items={table.caveats} />
      <Sources list={table.sources} />
    </>
  );
}

function SimpleBlock({ v }: { v: SimpleView }) {
  return (
    <>
      {v.flag ? <p role="note" className="mb-3 border border-risk/50 bg-raised p-3 text-xs font-semibold text-risk"><Val text={v.flag} /></p> : null}
      <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
        {v.rows.map((r) => <div key={r.label} className="flex flex-wrap justify-between gap-2 border-b border-line py-1.5"><dt className="text-fg-2"><Lbl text={r.label} /></dt><dd className="num text-fg"><Val text={r.value} /></dd></div>)}
      </dl>
      <Missing items={v.missing} />
      <Caveats items={v.caveats} />
      <Sources list={v.sources} />
    </>
  );
}

function ModulePanel({ mod, a, children }: { mod: ModuleKey; a: DeepAnchor; children: React.ReactNode }) {
  return (
    <Panel id={`deep-${mod}`} title={<L k={`mod.${mod}` as PanelKey} />} meta={<StatusLine mod={mod} a={a} />} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
      <p className={cn("mb-4", small)}><L k={`blurb.${mod}` as PanelKey} /></p>
      {children}
    </Panel>
  );
}

function Position({ p }: { p: { holder: string; text: string; file: string } }) {
  return <li><span className="text-fg">{p.holder}:</span> &ldquo;{p.text}&rdquo; <span className="text-fg-3">({p.file})</span></li>;
}

export function DeepResearch({ data, index }: { data: DeepResearchData; index: number }) {
  const a = data.anchors[index];
  const tech = technicalTable(a), reg = regimeTable(a), vol = volumeTable(a), micro = microstructureTable(a);
  const inter = intermarketBlocks(a), fund = fundamentalView(a), sent = sentimentView(a), quant = quantitativeView(a);
  const conflicts = conflictsView(a.conflicts);
  const kcs = knowledgeConflictsFor(data, a.knowledgeConflictIds);
  const rest = data.knowledgeConflicts.filter((k) => !a.knowledgeConflictIds.includes(k.id));
  const missing = missingView(a);
  const c = data.census;
  const n = (x: number) => x.toLocaleString("en-US");

  return (
    <>
      <nav aria-label="Historical time (as-of)" className="mt-6">
        <h2 className="text-2xs font-semibold uppercase tracking-widest text-fg-3"><L k="chooseTime" /></h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {orderedAnchors(data).map(({ index: i, anchor }) => (
            <li key={anchor.asOfUtc}>
              <Link href={`/research/deep?asof=${i}`} scroll={false} aria-current={i === index ? "page" : undefined} title={anchor.why}
                className={cn("num block rounded border px-2.5 py-1.5 text-xs", i === index ? "border-info bg-raised text-fg" : "border-line text-fg-2 hover:text-fg")}>{day(anchor.asOfUtc)} {anchor.asOfUtc.slice(11, 16)}</Link>
            </li>
          ))}
        </ul>
        <p className={cn("mt-2", small)}><L k="anchorsNote" a={[data.meta.anchorCount, a.why]} /></p>
        <p className={cn("mt-1", small)}><L k="quotesEnglish" /></p>
      </nav>

      <Panel id="deep-overview" title={<L k="snapshotAt" a={[utc(a.asOfUtc)]} />} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <p className={small}><L k="snapshotNote" /></p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {MODULES.map((m) => {
            const s = moduleSummary(a, m);
            const overall = s.total === 1 ? Object.keys(s.counts)[0] : s.counts.ok === s.total ? "ok" : s.counts.missing === s.total ? "missing" : "partial";
            return <li key={m} className={box}><a href={`#deep-${m}`} className="text-sm font-semibold text-fg underline-offset-2 hover:underline"><L k={`mod.${m}` as PanelKey} /></a><p className="mt-1.5"><Badge status={overall} /></p><p className={cn("mt-1.5", small)}><Summary counts={s.counts} total={s.total} perTimeframe={s.perTimeframe} /></p></li>;
          })}
        </ul>
        <dl className="mt-4 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          {integrityRows(a, data.meta.cutUtc).map((r) => <div key={r.label} className="flex flex-wrap justify-between gap-2 border-b border-line py-1.5"><dt className="text-fg-2"><Lbl text={r.label} /></dt><dd className="num text-fg"><Val text={r.value} /></dd></div>)}
        </dl>
        <p className={cn("mt-3", small)}>{a.conflicts.length > 0 ? <L k="conflictsFound" a={[a.conflicts.length]} /> : <L k="conflictsNone" />} <L k="missingKinds" a={[missing.length]} /></p>
      </Panel>

      <ModulePanel mod="technical" a={a}><TfTableView table={tech} caption="cap.technical" /></ModulePanel>
      <ModulePanel mod="regime" a={a}><TfTableView table={reg} caption="cap.regime" /></ModulePanel>
      <ModulePanel mod="volume" a={a}><TfTableView table={vol} caption="cap.volume" /></ModulePanel>
      <ModulePanel mod="microstructure" a={a}><TfTableView table={micro} caption="cap.microstructure" /></ModulePanel>

      <ModulePanel mod="intermarket" a={a}>
        <div className="grid gap-3 lg:grid-cols-3">
          {inter.blocks.map((b) => (
            <section key={b.tf} className={box}>
              <h3 className={h3}><L k="pairTitle" a={[b.tf]} /> <Badge status={b.status} /></h3>
              {b.status === "missing" ? <p className={cn("mt-2", small)}><L k="noPair" /></p> : (
                <>
                  <p className={cn("mt-2", small)}><L k="commonBars" /> <span className="num text-fg-2"><Val text={b.commonBars ?? "n/a"} /></span> · <L k="ratio" /> <span className="num text-fg-2"><Val text={b.ratio ?? "n/a"} /></span></p>
                  <table className="mt-3 w-full border-collapse text-left text-xs">
                    <caption className="sr-only"><L k="corrCaption" a={[b.tf]} /></caption>
                    <thead><tr className="border-b border-line text-fg-3"><th scope="col" className="py-1.5 pr-2 font-semibold"><L k="window" /></th><th scope="col" className="py-1.5 pr-2 font-semibold"><L k="corr" /></th><th scope="col" className="py-1.5 font-semibold"><L k="previousWindow" /></th></tr></thead>
                    <tbody className="divide-y divide-line">{b.correlations.map((r) => <tr key={r.window}><td className="num py-1.5 pr-2 text-fg-2">{r.window}</td><td className="num py-1.5 pr-2 text-fg"><Val text={r.corr} /></td><td className="num py-1.5 text-fg-2"><Val text={r.previous} /></td></tr>)}</tbody>
                  </table>
                </>
              )}
            </section>
          ))}
        </div>
        <Missing items={inter.missing} />
        <Caveats items={inter.caveats} />
        <Sources list={inter.sources} />
      </ModulePanel>

      <ModulePanel mod="fundamental" a={a}><SimpleBlock v={fund} /></ModulePanel>
      <ModulePanel mod="sentiment" a={a}><SimpleBlock v={sent} /></ModulePanel>

      <ModulePanel mod="quantitative" a={a}>
        <p role="note" className="mb-3 border border-line bg-raised p-3 text-xs text-fg-2"><L k="approx" /></p>
        <h3 className={h3}><L k="coverage" /></h3>
        <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-fg-2">{quant.coverage.map((x) => <li key={x.tf}><span className="text-fg">{x.tf}</span>: <span className="num"><Val text={x.bars} /></span> <L k="barsSince" /> <span className="num"><Val text={x.first} /></span></li>)}</ul>
        <h3 className={cn("mt-4", h3)}><L k="corrUncertainty" /></h3>
        <div className="mt-2 overflow-x-auto border border-line bg-raised">
          <table className="w-full min-w-[560px] border-collapse text-left text-xs">
            <caption className="sr-only"><L k="corrUncertaintyCap" /></caption>
            <thead><tr className="border-b border-line text-fg-3">{(["q.timeframe", "q.window", "q.pairs", "q.corr", "q.lag1", "q.neff", "q.interval"] as PanelKey[]).map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold"><L k={h} /></th>)}</tr></thead>
            <tbody className="divide-y divide-line">{quant.rows.map((r) => <tr key={`${r.pairTf}-${r.window}`}><td className="num px-3 py-2 text-fg-2">{r.pairTf}</td><td className="num px-3 py-2 text-fg-2">{r.window}</td><td className="num px-3 py-2 text-fg-2">{r.pairs}</td><td className="num px-3 py-2 text-fg"><Val text={r.corr} /></td><td className="num px-3 py-2 text-fg-2"><Val text={r.lag1} /></td><td className="num px-3 py-2 text-fg"><Val text={r.nEff} /></td><td className="num px-3 py-2 text-fg"><Val text={r.interval} /></td></tr>)}</tbody>
          </table>
        </div>
        <Missing items={quant.missing} />
        <Caveats items={quant.caveats} />
        <Sources list={quant.sources} />
      </ModulePanel>

      <Panel id="deep-conflicts" title={<L k="conflictsTitle" />} meta={<span><L k="conflictsMeta" a={[conflicts.length, kcs.length]} /></span>} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <p className={small}><L k="conflictsNote" /></p>
        <h3 className={cn("mt-4", h3)}><L k="betweenTf" /></h3>
        {conflicts.length === 0 ? <p className={cn("mt-2", small)}><L k="conflictsNone" /></p> : (
          <ul className="mt-2 grid gap-3 lg:grid-cols-2">{conflicts.map((k) => (
            <li key={k.id} className={box}>
              <p className="num text-2xs font-semibold uppercase tracking-widest text-risk">{k.id}</p>
              <p className="mt-1 text-xs text-fg-2">{k.rule}</p>
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">{k.observed.map((o) => <div key={o.scope} className="contents"><dt className="num text-fg-3">{o.scope}</dt><dd className="num text-fg">{o.value}</dd></div>)}</dl>
            </li>
          ))}</ul>
        )}
        <h3 className={cn("mt-6", h3)}><L k="betweenBooks" /></h3>
        <p className={cn("mt-1", small)}><L k="recordedNote" a={[data.knowledgeConflicts.length]} /></p>
        {kcs.length === 0 ? <p className={cn("mt-2", small)}><L k="noRecorded" /></p> : (
          <ul className="mt-2 space-y-3">{kcs.map((k) => (
            <li key={k.id} className={box}>
              <p className="num text-2xs font-semibold uppercase tracking-widest text-risk">{k.id} · {k.modules.join(", ")}</p>
              <p className="mt-1 text-sm text-fg">{k.topic}</p>
              <ul className="mt-3 space-y-2 text-xs text-fg-2">{k.positions.map((p, i) => <Position key={i} p={p} />)}</ul>
              <p className={cn("mt-3", small)}><L k="treatment" /> {k.treatment}.</p>
            </li>
          ))}</ul>
        )}
        {rest.length > 0 ? (
          <details className="mt-4">
            <summary className="cursor-pointer text-xs text-fg-2"><L k="otherRecorded" a={[rest.length]} /></summary>
            <ul className="mt-2 space-y-3">{rest.map((k) => (
              <li key={k.id} className={box}>
                <p className="num text-2xs font-semibold uppercase tracking-widest text-risk">{k.id} · {k.modules.join(", ")}</p>
                <p className="mt-1 text-sm text-fg">{k.topic}</p>
                <ul className="mt-3 space-y-2 text-xs text-fg-2">{k.positions.map((p, i) => <Position key={i} p={p} />)}</ul>
                <p className={cn("mt-3", small)}><L k="treatment" /> {k.treatment}.</p>
              </li>
            ))}</ul>
          </details>
        ) : null}
      </Panel>

      <Panel id="deep-missing" title={<L k="missingTitle" />} meta={<span><L k="missingMeta" a={[missing.length, data.knownAbsent.length]} /></span>} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <h3 className={h3}><L k="atTime" a={[utc(a.asOfUtc)]} /></h3>
        {missing.length === 0 ? <p className={cn("mt-2", small)}><L k="noneMissing" /></p> : <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs text-fg-2">{missing.map((m) => <li key={m.text}><strong className="text-fg"><L k="missingLabel" /></strong> {m.text} <span className="text-fg-3">[{m.where.join("; ")}]</span></li>)}</ul>}
        <h3 className={cn("mt-5", h3)}><L k="absentWhole" /></h3>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs text-fg-2">{data.knownAbsent.map((m) => <li key={m}><strong className="text-fg"><L k="missingLabel" /></strong> {m}</li>)}</ul>
      </Panel>

      <Panel id="deep-sources" title={<L k="registryTitle" />} meta={<span><RegistryCounts counts={data.registry.counts} /></span>} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <p className={small}><L k="registryNote" a={[data.meta.writtenOn]} /></p>
        <div className="mt-3 overflow-x-auto border border-line bg-raised">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <caption className="sr-only"><L k="registryTitle" /></caption>
            <thead><tr className="border-b border-line text-fg-3"><th scope="col" className="px-3 py-2 font-semibold"><L k="r.source" /></th><th scope="col" className="px-3 py-2 font-semibold"><L k="r.status" /></th><th scope="col" className="px-3 py-2 font-semibold"><L k="r.reason" /></th></tr></thead>
            <tbody className="divide-y divide-line align-top">{data.registry.sources.map((s) => <tr key={s.id}><td className="px-3 py-2"><code className="num text-fg">{s.id}</code><p className="mt-0.5 text-fg-3">{s.kind}</p></td><td className="px-3 py-2"><RegistryBadge status={s.status} /></td><td className="px-3 py-2 text-fg-2">{s.reason}</td></tr>)}</tbody>
          </table>
        </div>
      </Panel>

      <Panel id="deep-prior" title={<L k="priorTitle" />} meta={<span><L k="priorMeta" a={[data.meta.writtenOn]} /></span>} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <p className={small}>{data.priorEvidence.note}</p>
        <ul className="mt-3 grid gap-3 lg:grid-cols-2">{data.priorEvidence.status.map((s) => <li key={s.id} className={box}><p className="num text-2xs font-semibold uppercase tracking-widest text-risk">{s.id}</p><p className="mt-1 text-xs text-fg-2">&ldquo;{s.quote.text}&rdquo; <span className="text-fg-3">({s.quote.file})</span></p></li>)}</ul>
        <ul className="mt-3 space-y-3">{data.priorEvidence.families.map((f) => (
          <li key={f.id} className={box}>
            <h3 className={h3}>{f.title}</h3>
            <p className="mt-1 text-xs text-fg-2"><L k="verdict" /> {f.gateVerdict}</p>
            <ul className="mt-2 space-y-1 text-xs text-fg-2">{f.quotes.map((q, i) => <li key={i}>&ldquo;{q.text}&rdquo; <span className="text-fg-3">({q.holder})</span></li>)}</ul>
            <p className={cn("mt-2", small)}><L k="docLine" a={[f.doc, f.resultFiles.map((r) => `${r.file} ${r.sha256.slice(0, 12)}…`).join("; ")]} /></p>
          </li>
        ))}</ul>
      </Panel>

      <Panel id="deep-census" title={<L k="censusTitle" />} meta={<span><L k="censusMeta" a={[n(c.days), day(c.firstDayUtc), day(c.lastDayUtc)]} /></span>} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <p className={small}><L k="censusNote" a={[c.rule]} /></p>
        <p className="mt-3 text-xs text-fg-2"><L k="censusLine" a={[n(c.daysWithAnyConflict), n(c.days), c.integrityFailures]} /></p>
        <ul className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">{Object.entries(c.conflictDays).map(([k, v]) => <li key={k} className="flex justify-between gap-2 border-b border-line py-1.5"><span className="num text-fg-2">{k}</span><span className="num text-fg">{n(v)} <L k="days" /></span></li>)}</ul>
        <details className="mt-4">
          <summary className="cursor-pointer text-xs text-fg-2"><L k="statusByDays" /></summary>
          <div className="mt-2 overflow-x-auto border border-line bg-raised">
            <table className="w-full min-w-[420px] border-collapse text-left text-xs">
              <caption className="sr-only"><L k="daysPerStatus" /></caption>
              <thead><tr className="border-b border-line text-fg-3"><th scope="col" className="px-3 py-2 font-semibold"><L k="section" /></th>{["ok", "partial", "missing", "withheld-terms"].map((s) => <th key={s} scope="col" className="px-3 py-2 font-semibold"><L k={`status.${s}` as PanelKey} /></th>)}</tr></thead>
              <tbody className="divide-y divide-line">{censusRows(data).map((r) => <tr key={r.key}><th scope="row" className="num px-3 py-1.5 font-normal text-fg-2">{r.key}</th>{["ok", "partial", "missing", "withheld-terms"].map((s) => <td key={s} className="num px-3 py-1.5 text-fg">{n(r.days[s] ?? 0)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      </Panel>

      <Panel id="deep-method" title={<L k="methodTitle" />} meta={<span><L k="reportLevel" /></span>} className="mt-3" bodyClassName="px-4 pb-5 sm:px-5">
        <p className={small}><L k="methodNote" a={[data.regimeConstants.adxWeakBelow, data.regimeConstants.adxStrongAtOrAbove, data.regimeConstants.volatilityWindow, data.regimeConstants.spreadToAtrFlag]} /></p>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-fg-2"><L k="formulaSources" /></summary>
          <div className="mt-2 space-y-4">{Object.entries(data.conventions).map(([m, list]) => <section key={m} className={box}><h3 className={h3}>{(MODULES as readonly string[]).includes(m) ? <L k={`mod.${m}` as PanelKey} /> : m}</h3><ul className="mt-2 space-y-2 text-xs text-fg-2">{list.map((x) => <li key={x.name}><span className="text-fg">{x.name}</span> <span className="text-fg-3">[{x.tag}; <L k="evidenceLabel" /> {x.evidence}; <L k="useLabel" /> {x.use}]</span><br /><span className="text-fg-3">{x.source}</span></li>)}</ul></section>)}</div>
        </details>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-fg-2"><L k="standards" a={[data.quantitativeStandards.length]} /></summary>
          <ul className="mt-2 space-y-2 text-xs text-fg-2">{data.quantitativeStandards.map((s) => <li key={s.requirement} className={box}><span className="text-fg">{s.requirement}</span><br /><span className="text-fg-3">{s.source}</span><br /><L k="state" /> {s.state}</li>)}</ul>
        </details>
      </Panel>
    </>
  );
}

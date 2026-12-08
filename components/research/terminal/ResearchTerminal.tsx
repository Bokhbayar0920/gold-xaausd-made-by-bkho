"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Box, Layers, Maximize2, Minimize2, Pause, Play, RotateCcw } from "lucide-react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import type { VizPayload } from "@/lib/deep-viz";
import { METRIC_IDS } from "@/lib/deep-viz";
import { divergingColor, isDiverging, rampColor, toCss } from "@/lib/deep-viz-geometry";
import { CHARTS, TEXT, describeHit, fmt, pairTfLabel, type ChartId, type Hit } from "@/lib/deep-terminal-text";
import { Chart2D, GROUP_COLORS, STATUS_COLORS } from "./Chart2D";
import type { SceneSpec, Stage } from "./scene3d";

const SURFACE_METRICS = METRIC_IDS;
const VOL_HEIGHT = ["atrPctOfClose", "bollBandwidth"];
const VOL_COLOUR = ["volatilityPercentile", "atrPctOfClose", "adx14"];
const KNOWLEDGE_GROUPS = ["book", "book-note", "connection", "concept", "evidence", "index", "template", "family", "conflict"];

function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(window.WebGL2RenderingContext && c.getContext("webgl2")) || Boolean(window.WebGLRenderingContext && (c.getContext("webgl") || c.getContext("experimental-webgl")));
  } catch {
    return false;
  }
}

export function ResearchTerminal({ viz, anchorIndex }: { viz: VizPayload; anchorIndex: number }) {
  const { lang } = useI18n();
  const tx = TEXT[lang];
  const router = useRouter();
  const anchorChrono = viz.chronoOfIndex[anchorIndex] ?? 0;

  const [chart, setChart] = useState<ChartId>("surface");
  const [mode, setMode] = useState<"3d" | "2d">("3d");
  const [playing, setPlaying] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [heightMetric, setHeightMetric] = useState("adx14");
  const [colourMetric, setColourMetric] = useState<string>("same");
  const [volHeight, setVolHeight] = useState("atrPctOfClose");
  const [volColour, setVolColour] = useState("volatilityPercentile");
  const [events, setEvents] = useState(true);
  const [hiddenGroups, setHiddenGroups] = useState<string[]>(["template"]);
  const [hit, setHit] = useState<Hit | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const termRef = useRef<HTMLElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const specRef = useRef<SceneSpec | null>(null);

  // capabilities
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => { setReduced(mq.matches); if (mq.matches) setPlaying(false); };
    apply();
    mq.addEventListener("change", apply);
    setWebgl(webglAvailable());
    return () => mq.removeEventListener("change", apply);
  }, []);
  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === termRef.current || termRef.current?.classList.contains("dr-expanded") === true);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: "center", block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [chart, reduced]);

  const eff3d = mode === "3d" && webgl === true && !fatal;
  const isVol = chart === "volatility";
  const hMetric = isVol ? volHeight : heightMetric;
  const cMetric = isVol ? volColour : colourMetric === "same" ? null : colourMetric;
  const cMetricEff = cMetric === hMetric ? null : cMetric;

  const rows = useMemo(() => {
    const all = viz.anchors.map((a, i) => ({ a, i }));
    return (events ? all : all.filter((x) => x.a.yearEnd || x.i === anchorChrono)).map((x) => x.i);
  }, [viz.anchors, events, anchorChrono]);

  const spec = useMemo<SceneSpec>(() => ({
    chart, viz, tx, heightMetric: hMetric, colourMetric: cMetricEff, rows, highlight: anchorChrono, corrAnchor: anchorChrono, hiddenGroups, selectedNode: selected,
  }), [chart, viz, tx, hMetric, cMetricEff, rows, anchorChrono, hiddenGroups, selected]);
  specRef.current = spec;

  const onHover = useCallback((h: Hit | null) => setHit(h), []);
  const onPointer = useCallback((x: number, y: number, inside: boolean) => {
    const tip = tipRef.current;
    const host = tip?.offsetParent as HTMLElement | null; // the stage the tooltip is positioned in
    if (!tip || !host) return;
    if (!inside) { tip.style.opacity = "0"; return; }
    const r = host.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = Math.min(Math.max(8, x - r.left + 14), Math.max(8, r.width - w - 8));
    const top = y - r.top - h - 14 < 8 ? y - r.top + 18 : y - r.top - h - 14;
    tip.style.transform = `translate(${left}px, ${top}px)`;
    tip.style.opacity = "1";
  }, []);
  const onSelect = useCallback((h: Hit | null) => { setSelected(h && h.chart === "knowledge" ? h.node : null); }, []);

  // 3D stage lifecycle (lazy: three.js is only loaded here)
  useEffect(() => {
    if (!eff3d || !hostRef.current) return;
    let cancelled = false;
    let stage: Stage | null = null;
    setReady(false);
    import("./scene3d").then((mod) => {
      if (cancelled || !hostRef.current) return;
      stage = mod.createStage(hostRef.current, { onHover, onPointer, onSelect, onFatal: (r) => setFatal(r) }, { reducedMotion: reduced, playing: playing && !reduced });
      stageRef.current = stage;
      if (specRef.current) stage.setSpec(specRef.current);
      setReady(true);
    }).catch(() => { if (!cancelled) setFatal("load"); });
    return () => { cancelled = true; stageRef.current = null; stage?.dispose(); };
    // The stage is created once per 3D session; later changes flow through setSpec/setPlaying below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eff3d]);
  useEffect(() => { stageRef.current?.setSpec(spec); }, [spec, ready]);
  useEffect(() => { stageRef.current?.setPlaying(playing && !reduced); }, [playing, reduced, ready]);
  useEffect(() => { stageRef.current?.setReduced(reduced); }, [reduced, ready]);
  useEffect(() => { setHit(null); if (tipRef.current) tipRef.current.style.opacity = "0"; }, [chart, mode]);
  useEffect(() => { requestAnimationFrame(() => stageRef.current?.resize()); }, [fullscreen]);

  const toggleFullscreen = async () => {
    const el = termRef.current;
    if (!el) return;
    if (fullscreen) {
      el.classList.remove("dr-expanded");
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setFullscreen(false);
      return;
    }
    try {
      if (el.requestFullscreen) { await el.requestFullscreen(); setFullscreen(true); return; }
    } catch { /* fall through to the in-page expanded layout */ }
    el.classList.add("dr-expanded");
    setFullscreen(true);
  };

  const anchorOptions = viz.anchors;
  const changeAnchor = (chrono: number) => {
    const idx = viz.anchors[chrono].index;
    router.replace(`/research/deep?asof=${idx}`, { scroll: false });
  };

  const tooltipText = hit ? describeHit(hit, viz, tx, { heightMetric: hMetric, colourMetric: cMetricEff, corrAnchor: anchorChrono }) : "";
  const selectedNode = selected !== null ? viz.knowledge.nodes[selected] : null;
  const neighbours = useMemo(() => {
    if (selected === null) return [];
    const ids = new Set<number>();
    for (const e of viz.knowledge.edges) { if (e.a === selected) ids.add(e.b); if (e.b === selected) ids.add(e.a); }
    return [...ids].map((i) => viz.knowledge.nodes[i]).sort((a, b) => b.degree - a.degree);
  }, [selected, viz.knowledge]);

  const hm = viz.metrics.find((m) => m.id === hMetric);
  const cm = viz.metrics.find((m) => m.id === (cMetricEff ?? hMetric));
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const n of viz.knowledge.nodes) out[n.group] = (out[n.group] ?? 0) + 1;
    return out;
  }, [viz.knowledge]);
  const visibleKnowledge = viz.knowledge.nodes.filter((n) => !hiddenGroups.includes(n.group));
  const visIds = new Set(visibleKnowledge.map((n) => n.id));
  const visibleEdges = viz.knowledge.edges.filter((e) => visIds.has(e.a) && visIds.has(e.b));

  const surfaceCells = hm ? rows.reduce((s, r) => s + hm.values[r].filter((v) => v !== null).length, 0) : 0;
  const surfaceHoles = hm ? rows.length * viz.tfs.length - surfaceCells : 0;
  const summary = chart === "knowledge" ? tx.summary.knowledge(visibleKnowledge.length, visibleEdges.length, viz.knowledge.meta.unresolved)
    : chart === "radar" ? tx.summary.radar(viz.radarDays)
    : chart === "correlation" ? `${viz.anchors[anchorChrono].date}` : tx.summary.surface(surfaceCells, surfaceHoles, rows.length);

  const gradient = (colour: boolean) => {
    const stops = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      const c = colour && cm && isDiverging(cm) ? divergingColor(t * 2 - 1) : rampColor(t);
      return `${toCss(c)} ${t * 100}%`;
    });
    return `linear-gradient(90deg, ${stops.join(", ")})`;
  };
  const corrGradient = `linear-gradient(90deg, ${Array.from({ length: 9 }, (_, i) => `${toCss(divergingColor((i / 8) * 2 - 1))} ${(i / 8) * 100}%`).join(", ")})`;

  const showSurfaceOpts = chart === "surface";
  const modeLabel = eff3d ? tx.controls.view3d : tx.controls.view2d;

  return (
    <section ref={termRef} id="terminal" className="dr-term" aria-label={tx.terminal} data-chart={chart} data-mode={eff3d ? "3d" : "2d"} data-ready={ready ? "true" : "false"}>
      <header className="dr-term-head">
        <div>
          <p className="dr-eyebrow">{tx.terminalSub}</p>
          <h2 className="dr-term-title">{tx.terminal}</h2>
        </div>
        <div className="dr-chips" aria-label={tx.controls.asof}>
          <span className="dr-chip dr-chip-gold">{viz.anchors[anchorChrono].date}</span>
          <span className="dr-chip">{viz.cutDate}</span>
          <span className="dr-chip">{viz.anchors.length} · {viz.tfs.length} TF</span>
        </div>
      </header>

      <div className="dr-bar">
        <div ref={tabsRef} role="tablist" aria-label={tx.controls.chart} className="dr-tabs">
          {CHARTS.map((c) => (
            <button key={c} type="button" role="tab" id={`dr-tab-${c}`} aria-selected={chart === c} aria-controls="dr-stage-panel" tabIndex={chart === c ? 0 : -1} className="dr-tab" onClick={() => { setChart(c); setSelected(null); }}
              onKeyDown={(e) => { const i = CHARTS.indexOf(c); if (e.key === "ArrowRight") { setChart(CHARTS[(i + 1) % CHARTS.length]); } if (e.key === "ArrowLeft") { setChart(CHARTS[(i + CHARTS.length - 1) % CHARTS.length]); } }}>
              <span className="dr-tab-long">{tx.chartNames[c]}</span><span className="dr-tab-short">{tx.chartShort[c]}</span>
            </button>
          ))}
        </div>
        <div className="dr-controls" role="group" aria-label={tx.controls.viewMode}>
          <div className="dr-seg" role="radiogroup" aria-label={tx.controls.viewMode}>
            <button type="button" role="radio" aria-checked={eff3d} disabled={webgl === false || Boolean(fatal)} onClick={() => setMode("3d")}><Box aria-hidden size={15} /><span>{tx.controls.view3d}</span></button>
            <button type="button" role="radio" aria-checked={!eff3d} onClick={() => setMode("2d")}><Layers aria-hidden size={15} /><span>{tx.controls.view2d}</span></button>
          </div>
          <button type="button" className="dr-btn" disabled={!eff3d || reduced} aria-pressed={playing && !reduced} onClick={() => setPlaying((p) => !p)}>
            {playing && !reduced ? <Pause aria-hidden size={15} /> : <Play aria-hidden size={15} />}<span>{playing && !reduced ? tx.controls.pause : tx.controls.play}</span>
          </button>
          <button type="button" className="dr-btn" disabled={!eff3d} onClick={() => stageRef.current?.resetCamera()}><RotateCcw aria-hidden size={15} /><span>{tx.controls.reset}</span></button>
          <button type="button" className="dr-btn" aria-pressed={fullscreen} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize2 aria-hidden size={15} /> : <Maximize2 aria-hidden size={15} />}<span>{fullscreen ? tx.controls.exitFullscreen : tx.controls.fullscreen}</span>
          </button>
        </div>
      </div>

      <div className="dr-options">
        {(showSurfaceOpts || isVol) ? (
          <>
            <label className="dr-field"><span>{tx.controls.height}</span>
              <select value={hMetric} onChange={(e) => (isVol ? setVolHeight(e.target.value) : setHeightMetric(e.target.value))}>
                {(isVol ? VOL_HEIGHT : SURFACE_METRICS).map((m) => <option key={m} value={m}>{tx.metrics[m]}</option>)}
              </select>
            </label>
            <label className="dr-field"><span>{tx.controls.colour}</span>
              <select value={isVol ? volColour : colourMetric} onChange={(e) => (isVol ? setVolColour(e.target.value) : setColourMetric(e.target.value))}>
                {!isVol ? <option value="same">{tx.controls.sameAsHeight}</option> : null}
                {(isVol ? VOL_COLOUR : SURFACE_METRICS).map((m) => <option key={m} value={m}>{tx.metrics[m]}</option>)}
              </select>
            </label>
            <label className="dr-check"><input type="checkbox" checked={events} onChange={(e) => setEvents(e.target.checked)} /><span>{tx.controls.events}</span></label>
          </>
        ) : null}
        <label className="dr-field"><span>{tx.controls.dates}</span>
          <select value={anchorChrono} onChange={(e) => changeAnchor(Number(e.target.value))}>
            {anchorOptions.map((a, i) => <option key={a.iso} value={i}>{a.date}{a.yearEnd ? "" : " ◆"}</option>)}
          </select>
        </label>
        {chart === "knowledge" ? (
          <div className="dr-groups" role="group" aria-label={tx.controls.group}>
            {KNOWLEDGE_GROUPS.filter((g) => counts[g]).map((g) => {
              const on = !hiddenGroups.includes(g);
              return (
                <button key={g} type="button" className="dr-gchip" aria-pressed={on} onClick={() => setHiddenGroups((h) => (on ? [...h, g] : h.filter((x) => x !== g)))}>
                  <i aria-hidden style={{ background: GROUP_COLORS[g] }} />{tx.groups[g]} <b>{counts[g]}</b>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div id="dr-stage-panel" role="tabpanel" aria-labelledby={`dr-tab-${chart}`} className={eff3d ? "dr-stage" : "dr-stage dr-stage--flat"} data-mode={modeLabel}>
        <div className="dr-stage-bg" aria-hidden />
        {eff3d ? (
          <div ref={hostRef} className="dr-host" role="img" aria-label={tx.stageLabel[chart]} tabIndex={0} />
        ) : (
          <div className="dr-flat">
            <Chart2D chart={chart} viz={viz} tx={tx} heightMetric={hMetric} colourMetric={cMetricEff} rows={rows} highlight={anchorChrono} corrAnchor={anchorChrono} hiddenGroups={hiddenGroups} selectedNode={selected} onHover={onHover} onPointer={onPointer} onSelect={onSelect} />
          </div>
        )}
        {eff3d && !ready ? <p className="dr-overlay-note">{tx.loading}</p> : null}
        {eff3d ? <p className="dr-gesture">{tx.gestures}</p> : null}
        <div ref={tipRef} className="dr-tip" role="status" aria-live="polite">{tooltipText}</div>

        <div className="dr-legend" aria-label="legend">
          {chart === "surface" || chart === "volatility" ? (
            <>
              <span className="dr-legend-title">{tx.metrics[cMetricEff ?? hMetric]}</span>
              <span className="dr-ramp" style={{ background: gradient(true) }} aria-hidden />
              <span className="dr-legend-range"><span>{cm ? fmt(cm.lo, 3) : ""}</span><span>{cm ? fmt(cm.hi, 3) : ""}</span></span>
              <span className="dr-legend-line"><i className="dr-dot" />{tx.legend.real}</span>
              <span className="dr-legend-line"><i className="dr-hole" />{tx.legend.hole}</span>
            </>
          ) : null}
          {chart === "correlation" ? (
            <>
              <span className="dr-legend-title">{tx.legend.corrTitle}</span>
              <span className="dr-ramp" style={{ background: corrGradient }} aria-hidden />
              <span className="dr-legend-range"><span>−1</span><span>0</span><span>1</span></span>
              <span className="dr-legend-line"><i className="dr-ring" />{tx.legend.ring}</span>
            </>
          ) : null}
          {chart === "radar" ? (
            <>
              {(["ok", "partial", "missing", "withheld-terms"] as const).map((s) => <span key={s} className="dr-legend-line"><i className="dr-swatch" style={{ background: STATUS_COLORS[s] }} />{tx.status[s]}</span>)}
            </>
          ) : null}
          {chart === "knowledge" ? (
            <>
              <span className="dr-legend-line"><i className="dr-edge dr-edge-link" />{tx.edgeKinds.link}</span>
              <span className="dr-legend-line"><i className="dr-edge dr-edge-names" />{tx.edgeKinds.names}</span>
            </>
          ) : null}
        </div>
      </div>

      <p className="dr-blurb">{tx.chartBlurb[chart]}</p>
      <p className="dr-summary">{summary}</p>
      <p className="dr-note">{tx.chartNote[chart]}</p>
      {eff3d ? <p className="dr-note dr-note-dim">{tx.particles}{reduced ? ` ${tx.reducedMotion}` : ""}</p> : null}
      {webgl === false || fatal ? <p className="dr-note dr-warn">{tx.noWebgl}</p> : null}
      {!eff3d && reduced && webgl !== false && !fatal ? <p className="dr-note dr-note-dim">{tx.reducedMotion}</p> : null}

      {chart === "correlation" ? (
        <div className="dr-markets">
          <h3>{tx.market.title}</h3>
          <ul>
            {viz.markets.map((m) => (
              <li key={m.id} data-state={m.state} title={m.reason}>
                <b>{m.id}</b><span>{tx.market[m.state]}</span>
              </li>
            ))}
          </ul>
          <p className="dr-note dr-note-dim">{tx.market.note}</p>
        </div>
      ) : null}

      {chart === "knowledge" ? (
        <div className="dr-selected" aria-live="polite">
          <h3>{tx.selected.title}</h3>
          {selectedNode ? (
            <>
              <p><b>{selectedNode.label}</b> · {tx.groups[selectedNode.group]}{selectedNode.status ? ` · ${selectedNode.status}` : ""} · {tx.selected.linked(selectedNode.degree)}</p>
              {selectedNode.detail ? <p className="dr-note dr-note-dim">{selectedNode.detail}</p> : null}
              {neighbours.length ? <p className="dr-neigh"><span>{tx.selected.neighbours}:</span> {neighbours.slice(0, 14).map((n) => n.label).join(" · ")}{neighbours.length > 14 ? ` · +${neighbours.length - 14}` : ""}</p> : null}
              <button type="button" className="dr-btn" onClick={() => setSelected(null)}>{tx.selected.clear}</button>
            </>
          ) : <p className="dr-note dr-note-dim">{tx.selected.none}</p>}
        </div>
      ) : null}

      <details className="dr-table">
        <summary>{tx.table.show}</summary>
        <TerminalTable chart={chart} viz={viz} tx={tx} rows={rows} heightMetric={hMetric} corrAnchor={anchorChrono} />
      </details>

      <details className="dr-honest">
        <summary>{tx.honest.title}</summary>
        <ul>{tx.honest.items.map((s) => <li key={s}>{s}</li>)}</ul>
      </details>
    </section>
  );
}

function TerminalTable({ chart, viz, tx, rows, heightMetric, corrAnchor }: { chart: ChartId; viz: VizPayload; tx: (typeof TEXT)["en"]; rows: number[]; heightMetric: string; corrAnchor: number }) {
  if (chart === "surface" || chart === "volatility") {
    const m = viz.metrics.find((x) => x.id === heightMetric)!;
    return (
      <div className="dr-table-wrap">
        <table>
          <caption>{tx.metrics[heightMetric]}</caption>
          <thead><tr><th scope="col">{tx.table.anchorCol}</th>{viz.tfs.map((t) => <th key={t} scope="col">{t}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r}><th scope="row">{viz.anchors[r].date}</th>{viz.tfs.map((t, c) => <td key={t}>{m.values[r][c] === null ? tx.table.missing : fmt(m.values[r][c] as number, 4)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (chart === "correlation") {
    const rs = viz.corr[corrAnchor];
    return (
      <div className="dr-table-wrap">
        <table>
          <caption>{viz.anchors[corrAnchor].date}</caption>
          <thead><tr><th scope="col">{tx.table.corrRow}</th>{[20, 60, 250].map((w) => <th key={w} scope="col">{tx.axes.bars(w)}</th>)}</tr></thead>
          <tbody>{rs.map((r) => <tr key={r.tf}><th scope="row">{pairTfLabel(r.tf)}</th>{r.windows.map((w, i) => <td key={i}>{w ? `${fmt(w.corr, 4)}${w.previous !== null ? ` (${fmt(w.previous, 4)})` : ""}` : tx.table.missing}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (chart === "radar") {
    const st = ["ok", "partial", "missing", "withheld-terms"];
    return (
      <div className="dr-table-wrap">
        <table>
          <thead><tr><th scope="col" />{st.map((s) => <th key={s} scope="col">{tx.status[s]}</th>)}<th scope="col">Σ</th></tr></thead>
          <tbody>{viz.radar.map((r) => <tr key={r.module}><th scope="row">{tx.modules[r.module]}</th>{st.map((s) => <td key={s}>{(r.counts[s] ?? 0).toLocaleString("en-US")}</td>)}<td>{r.total.toLocaleString("en-US")}</td></tr>)}</tbody>
        </table>
      </div>
    );
  }
  const books = viz.knowledge.nodes.filter((n) => n.group === "book").sort((a, b) => b.degree - a.degree);
  return (
    <div className="dr-table-wrap">
      <table>
        <thead><tr><th scope="col">{tx.groups.book}</th><th scope="col">{tx.selected.neighbours}</th><th scope="col">status</th></tr></thead>
        <tbody>{books.map((b) => <tr key={b.id}><th scope="row">{b.label}</th><td>{b.degree}</td><td>{b.status ?? "—"}</td></tr>)}</tbody>
      </table>
    </div>
  );
}


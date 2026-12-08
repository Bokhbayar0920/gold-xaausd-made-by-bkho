"use client";

/**
 * 2D rendering of the same projection the 3D stage draws. Used when the viewer picks 2D, when WebGL is unavailable,
 * and as a screen-reader-friendly view. Same numbers, same holes: a missing cell is shown as missing.
 */
import type { CSSProperties } from "react";
import type { VizPayload } from "@/lib/deep-viz";
import { RADAR_STATUSES } from "@/lib/deep-viz";
import { NO_DATA_COLOR, buildRadar, divergingColor, isDiverging, rampColor, toCss } from "@/lib/deep-viz-geometry";
import type { ChartId, Hit, Tx } from "@/lib/deep-terminal-text";
import { describeHit, fmt, pairTfLabel } from "@/lib/deep-terminal-text";

export interface Chart2DProps {
  chart: ChartId;
  viz: VizPayload;
  tx: Tx;
  heightMetric: string;
  colourMetric: string | null;
  rows: number[];
  highlight: number | null;
  corrAnchor: number;
  hiddenGroups: string[];
  selectedNode: number | null;
  onHover(hit: Hit | null): void;
  onPointer(x: number, y: number, inside: boolean): void;
  onSelect(hit: Hit | null): void;
}

const STATUS_CSS: Record<string, string> = { ok: "#739cff", partial: "#d4b77a", missing: "#7b8aa3", "withheld-terms": "#cfe3ff" };
const GROUP_CSS: Record<string, string> = {
  book: "#d4b77a", "book-note": "#b89f6e", connection: "#739cff", concept: "#5878c4", evidence: "#cfe3ff", index: "#94a3b8", template: "#52647f", conflict: "#ffb020", family: "#8fd3d0",
};
export const GROUP_COLORS = GROUP_CSS;
export const STATUS_COLORS = STATUS_CSS;

function cellColour(viz: VizPayload, metricId: string, row: number, col: number): string {
  const m = viz.metrics.find((x) => x.id === metricId);
  const v = m ? m.values[row][col] : null;
  if (!m || v === null) return toCss(NO_DATA_COLOR);
  return toCss(isDiverging(m) ? divergingColor(v / (m.hi || 1)) : rampColor((v - m.lo) / (m.hi - m.lo)));
}

function Heatmap(p: Chart2DProps) {
  const { viz, tx, rows } = p;
  const hm = viz.metrics.find((m) => m.id === p.heightMetric)!;
  const colourId = p.colourMetric ?? p.heightMetric;
  const text = (hit: Hit) => describeHit(hit, viz, tx, { heightMetric: p.heightMetric, colourMetric: p.colourMetric, corrAnchor: p.corrAnchor });
  const chart = p.chart === "volatility" ? "volatility" : "surface";
  const style = { "--dr-cols": viz.tfs.length } as CSSProperties;
  return (
    <div className="dr2d-heat" style={style} role="table" aria-label={tx.chartNames[p.chart]}>
      <div className="dr2d-heat-head" role="row">
        <span role="columnheader">{tx.table.anchorCol}</span>
        {viz.tfs.map((tf) => <span key={tf} role="columnheader">{tf}</span>)}
      </div>
      {rows.map((src) => {
        const a = viz.anchors[src];
        return (
          <div key={src} className="dr2d-heat-row" role="row" data-active={p.highlight === src ? "true" : undefined}>
            <span role="rowheader" className="dr2d-heat-date">{a.date}</span>
            {viz.tfs.map((tf, c) => {
              const v = hm.values[src][c];
              const hit: Hit = { chart, row: src, col: c };
              const bg = cellColour(viz, colourId, src, c);
              return (
                <button
                  key={tf}
                  type="button"
                  role="cell"
                  className="dr2d-cell"
                  data-hole={v === null ? "true" : undefined}
                  style={v === null ? undefined : { background: bg }}
                  aria-label={text(hit)}
                  onPointerEnter={() => p.onHover(hit)}
                  onPointerLeave={() => p.onHover(null)}
                  onPointerMove={(e) => p.onPointer(e.clientX, e.clientY, true)}
                  onFocus={(e) => { p.onHover(hit); const r = e.currentTarget.getBoundingClientRect(); p.onPointer(r.left + r.width / 2, r.top, true); }}
                  onBlur={() => p.onHover(null)}
                  onClick={(e) => { p.onSelect(hit); p.onPointer(e.clientX, e.clientY, true); }}
                >
                  {v === null ? "—" : String(Number(v.toPrecision(3)))}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function CorrGrid(p: Chart2DProps) {
  const { viz, tx } = p;
  const rows = viz.corr[p.corrAnchor];
  const text = (hit: Hit) => describeHit(hit, viz, tx, { heightMetric: p.heightMetric, colourMetric: p.colourMetric, corrAnchor: p.corrAnchor });
  return (
    <div className="dr2d-heat dr2d-corr" style={{ "--dr-cols": 3 } as CSSProperties} role="table" aria-label={tx.chartNames.correlation}>
      <div className="dr2d-heat-head" role="row">
        <span role="columnheader">{tx.table.corrRow}</span>
        {[20, 60, 250].map((w) => <span key={w} role="columnheader">{tx.axes.bars(w)}</span>)}
      </div>
      {rows.map((r, ri) => (
        <div key={r.tf} className="dr2d-heat-row" role="row">
          <span role="rowheader" className="dr2d-heat-date">{pairTfLabel(r.tf)}</span>
          {r.windows.map((w, ci) => {
            const hit: Hit = { chart: "correlation", row: ri, col: ci };
            const bg = w ? toCss(divergingColor(w.corr)) : undefined;
            return (
              <button
                key={ci}
                type="button"
                role="cell"
                className="dr2d-cell dr2d-cell-big"
                data-hole={w ? undefined : "true"}
                style={bg ? { background: bg } : undefined}
                aria-label={text(hit)}
                onPointerEnter={() => p.onHover(hit)}
                onPointerLeave={() => p.onHover(null)}
                onPointerMove={(e) => p.onPointer(e.clientX, e.clientY, true)}
                onFocus={(e) => { p.onHover(hit); const b = e.currentTarget.getBoundingClientRect(); p.onPointer(b.left + b.width / 2, b.top, true); }}
                onBlur={() => p.onHover(null)}
                onClick={(e) => { p.onSelect(hit); p.onPointer(e.clientX, e.clientY, true); }}
              >
                {w ? <><strong>{fmt(w.corr, 3)}</strong>{w.previous !== null ? <small>{"↻ " + fmt(w.previous, 3)}</small> : null}</> : "—"}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Radar2D(p: Chart2DProps) {
  const { viz, tx } = p;
  const spokes = buildRadar(viz.radar, RADAR_STATUSES);
  const C = 200, R = 140;
  const pt = (a: number, r: number): [number, number] => [C + Math.sin(a) * r, C - Math.cos(a) * r];
  const text = (hit: Hit) => describeHit(hit, viz, tx, { heightMetric: p.heightMetric, colourMetric: p.colourMetric, corrAnchor: p.corrAnchor });
  return (
    <svg className="dr2d-svg" viewBox="0 0 400 400" role="img" aria-label={tx.chartNames.radar}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <polygon points={spokes.map((s) => pt(s.angle, R * f).join(",")).join(" ")} fill="none" stroke="#739cff" strokeOpacity={f === 1 ? 0.5 : 0.2} />
          <text x={C + 4} y={C - R * f - 3} className="dr2d-tick">{f * 100}%</text>
        </g>
      ))}
      {spokes.map((s) => { const [x, y] = pt(s.angle, R); return <line key={s.module} x1={C} y1={C} x2={x} y2={y} stroke="#739cff" strokeOpacity={0.3} />; })}
      {RADAR_STATUSES.map((st) => (
        <polygon key={st} points={spokes.map((s) => pt(s.angle, (s.shares[st] ?? 0) * R).join(",")).join(" ")} fill={STATUS_CSS[st]} fillOpacity={0.14} stroke={STATUS_CSS[st]} strokeWidth={1.6} />
      ))}
      {RADAR_STATUSES.map((st) => spokes.map((s, mi) => {
        const [x, y] = pt(s.angle, (s.shares[st] ?? 0) * R);
        const hit: Hit = { chart: "radar", module: mi, status: st };
        return (
          <circle
            key={st + mi} cx={x} cy={y} r={5} fill={STATUS_CSS[st]} stroke="#070a10" strokeWidth={1}
            tabIndex={0} role="img" aria-label={text(hit)} className="dr2d-dot"
            onPointerEnter={() => p.onHover(hit)} onPointerLeave={() => p.onHover(null)}
            onPointerMove={(e) => p.onPointer(e.clientX, e.clientY, true)}
            onFocus={(e) => { p.onHover(hit); const b = e.currentTarget.getBoundingClientRect(); p.onPointer(b.left, b.top, true); }}
            onBlur={() => p.onHover(null)}
            onClick={(e) => { p.onSelect(hit); p.onPointer(e.clientX, e.clientY, true); }}
          />
        );
      }))}
      {spokes.map((s) => { const [x, y] = pt(s.angle, R + 22); return <text key={s.module} x={x} y={y} textAnchor="middle" dominantBaseline="middle" className="dr2d-axis">{tx.modules[s.module]}</text>; })}
    </svg>
  );
}

function Network2D(p: Chart2DProps) {
  const { viz, tx } = p;
  const K = viz.knowledge;
  const hidden = new Set(p.hiddenGroups);
  const W = 640, H = 520, S = 215;
  // top-down view of the same layout the 3D stage uses (x, y); depth z is dropped
  const X = (id: number) => W / 2 + K.nodes[id].pos[0] * S * 0.95;
  const Y = (id: number) => H / 2 + K.nodes[id].pos[1] * S * 0.78;
  const visible = K.nodes.filter((n) => !hidden.has(n.group));
  const ok = new Set(visible.map((n) => n.id));
  const edges = K.edges.filter((e) => ok.has(e.a) && ok.has(e.b));
  const focus = p.selectedNode;
  const near = new Set<number>(focus === null ? [] : [focus]);
  if (focus !== null) for (const e of edges) { if (e.a === focus) near.add(e.b); if (e.b === focus) near.add(e.a); }
  return (
    <svg className="dr2d-svg dr2d-net" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tx.chartNames.knowledge}>
      <g>
        {edges.filter((e) => e.kind === "link").map((e, i) => (
          <line key={i} x1={X(e.a)} y1={Y(e.a)} x2={X(e.b)} y2={Y(e.b)} stroke="#739cff" strokeOpacity={focus === null ? 0.09 : (e.a === focus || e.b === focus ? 0.6 : 0.03)} />
        ))}
        {edges.filter((e) => e.kind === "names").map((e, i) => (
          <line key={"n" + i} x1={X(e.a)} y1={Y(e.a)} x2={X(e.b)} y2={Y(e.b)} stroke="#d4b77a" strokeOpacity={0.85} strokeWidth={1.4} />
        ))}
      </g>
      {visible.map((n) => {
        const hit: Hit = { chart: "knowledge", node: n.id };
        const r = 3 + Math.sqrt(n.degree) * 0.9;
        const dim = focus !== null && !near.has(n.id);
        const label = n.group === "book" ? n.label.split(" - ")[0] : n.group === "conflict" ? n.label.split("-")[0] : null;
        return (
          <g key={n.id}>
            <circle
              cx={X(n.id)} cy={Y(n.id)} r={r} fill={GROUP_CSS[n.group]} fillOpacity={dim ? 0.2 : 0.95} stroke={focus === n.id ? "#fff" : "#070a10"} strokeWidth={focus === n.id ? 2 : 0.8}
              tabIndex={0} role="img" aria-label={describeHit(hit, viz, tx, { heightMetric: p.heightMetric, colourMetric: p.colourMetric, corrAnchor: p.corrAnchor })} className="dr2d-dot"
              onPointerEnter={() => p.onHover(hit)} onPointerLeave={() => p.onHover(null)}
              onPointerMove={(e) => p.onPointer(e.clientX, e.clientY, true)}
              onFocus={(e) => { p.onHover(hit); const b = e.currentTarget.getBoundingClientRect(); p.onPointer(b.left, b.top, true); }}
              onBlur={() => p.onHover(null)}
              onClick={(e) => { p.onSelect(hit); p.onPointer(e.clientX, e.clientY, true); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); p.onSelect(hit); } }}
            />
            {label ? <text x={X(n.id)} y={Y(n.id) - r - 4} textAnchor="middle" className="dr2d-axis dr2d-node-label">{label}</text> : null}
          </g>
        );
      })}
    </svg>
  );
}

export function Chart2D(p: Chart2DProps) {
  switch (p.chart) {
    case "surface":
    case "volatility": return <Heatmap {...p} />;
    case "correlation": return <CorrGrid {...p} />;
    case "knowledge": return <Network2D {...p} />;
    case "radar": return <Radar2D {...p} />;
  }
}

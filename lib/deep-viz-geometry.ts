/**
 * Data-to-geometry mapping for the terminal's 3D scenes (pure; no three.js).
 * Rules: one vertex per real value, none for a missing value; heights are linear in the value on the stated domain;
 * nothing is smoothed, filled or interpolated between vertices except the flat faces drawn between four real neighbours.
 */
import type { VizCorrTf, VizMetric, VizRadar } from "./deep-viz";

export type RGB = [number, number, number];

/** Sequential ramp used for "low to high": navy, project info blue, project gold. Values are 0..1 floats. */
const RAMP: [number, RGB][] = [
  [0, [0.1, 0.17, 0.32]],
  [0.5, [0.45, 0.61, 1]],
  [1, [0.83, 0.72, 0.48]],
];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function rampColor(t: number): RGB {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < RAMP.length; i++) {
    if (x <= RAMP[i][0]) {
      const [t0, c0] = RAMP[i - 1], [t1, c1] = RAMP[i];
      const u = (x - t0) / (t1 - t0);
      return [lerp(c0[0], c1[0], u), lerp(c0[1], c1[1], u), lerp(c0[2], c1[2], u)];
    }
  }
  return RAMP[RAMP.length - 1][1];
}
/** Diverging ramp for signed values: gold for negative, dark neutral at zero, blue for positive. t in -1..1. */
export function divergingColor(t: number): RGB {
  const x = Math.min(1, Math.max(-1, t));
  const mid: RGB = [0.1, 0.13, 0.2];
  const end: RGB = x < 0 ? [0.83, 0.72, 0.48] : [0.45, 0.61, 1];
  const u = Math.abs(x);
  return [lerp(mid[0], end[0], u), lerp(mid[1], end[1], u), lerp(mid[2], end[2], u)];
}
/** Signed measures centred on zero (a symmetric domain) use the diverging ramp; the others use the sequential ramp. */
export const isDiverging = (m: Pick<VizMetric, "domain" | "lo" | "hi">) => m.domain === "symmetric" || (m.lo < 0 && Math.abs(m.lo + m.hi) < 1e-9);
export const NO_DATA_COLOR: RGB = [0.35, 0.4, 0.5];
export const toCss = (c: RGB) => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

/** Tick values spanning lo..hi on a 1/2/5 grid (at most about `count` of them). */
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / Math.max(1, count);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  const step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

/** x runs along the fixed times (rows), z along the six timeframes (columns), y is the value. */
export const SURFACE_DIMS = { width: 9, depth: 5.2, height: 2.6 };

export interface SurfaceMesh {
  /** xyz of each real value, row-major over the cells that have a value */
  positions: Float32Array;
  colors: Float32Array;
  /** (row, col) of each vertex */
  cells: [number, number][];
  /** triangle indices into the vertices; only quads whose four corners are real */
  indices: Uint32Array;
  /** cells with no value (drawn as hollow markers, never as surface) */
  holes: [number, number][];
  /** line segments between horizontally/vertically adjacent real vertices (vertex index pairs) */
  links: [number, number][];
  /** world y of the zero plane when the domain spans zero, else null */
  zeroY: number | null;
}

/** Height of a value on its metric's domain, 0..height (linear). */
export function heightOf(v: number, m: Pick<VizMetric, "lo" | "hi">, height = SURFACE_DIMS.height): number {
  return ((v - m.lo) / (m.hi - m.lo)) * height;
}

export function buildSurface(metric: VizMetric, colorMetric: VizMetric | null, rows: number[], dims = SURFACE_DIMS): SurfaceMesh {
  const nCols = metric.values[0]?.length ?? 0;
  const nRows = rows.length;
  const vert = new Map<string, number>();
  const cells: [number, number][] = [];
  const holes: [number, number][] = [];
  const pos: number[] = [];
  const col: number[] = [];
  const xOf = (r: number) => (nRows > 1 ? (r / (nRows - 1) - 0.5) * dims.width : 0);
  const zOf = (c: number) => (nCols > 1 ? (c / (nCols - 1) - 0.5) * dims.depth : 0);
  rows.forEach((src, r) => {
    for (let c = 0; c < nCols; c++) {
      const v = metric.values[src][c];
      if (v === null) { holes.push([r, c]); continue; }
      vert.set(`${r},${c}`, cells.length);
      cells.push([r, c]);
      pos.push(xOf(r), heightOf(v, metric, dims.height), zOf(c));
      const cv = colorMetric ? colorMetric.values[src][c] : v;
      const cm = colorMetric ?? metric;
      const rgb = cv === null ? NO_DATA_COLOR : isDiverging(cm) ? divergingColor(cv / (cm.hi || 1)) : rampColor((cv - cm.lo) / (cm.hi - cm.lo));
      col.push(rgb[0], rgb[1], rgb[2]);
    }
  });
  const idx: number[] = [];
  const links: [number, number][] = [];
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const a = vert.get(`${r},${c}`);
      const right = vert.get(`${r},${c + 1}`);
      const down = vert.get(`${r + 1},${c}`);
      const diag = vert.get(`${r + 1},${c + 1}`);
      if (a !== undefined && right !== undefined) links.push([a, right]);
      if (a !== undefined && down !== undefined) links.push([a, down]);
      if (a !== undefined && right !== undefined && down !== undefined && diag !== undefined) idx.push(a, down, right, right, down, diag);
    }
  }
  return {
    positions: new Float32Array(pos),
    colors: new Float32Array(col),
    cells,
    indices: new Uint32Array(idx),
    holes,
    links,
    zeroY: metric.lo < 0 && metric.hi > 0 ? heightOf(0, metric, dims.height) : null,
  };
}
// ---- correlation bars ----
export interface BarCell { row: number; col: number; value: number | null; height: number; x: number; z: number }
export const BAR_DIMS = { size: 0.95, gap: 0.6, height: 2 };
/** One bar per (pair timeframe, window); height = corr * height (so -1..1 maps to -height..height around the zero plane). */
export function buildBars(rows: VizCorrTf[], dims = BAR_DIMS): BarCell[] {
  const out: BarCell[] = [];
  rows.forEach((tf, row) => {
    tf.windows.forEach((w, col) => {
      const pitch = dims.size + dims.gap;
      out.push({ row, col, value: w ? w.corr : null, height: w ? w.corr * dims.height : 0, x: (col - 1) * pitch, z: (row - (rows.length - 1) / 2) * pitch });
    });
  });
  return out;
}

// ---- radar ----
export interface RadarSpoke { module: string; angle: number; shares: Record<string, number | null> }
/** Share of census cells per status for each module (count / total). null only when the module has no cells at all. */
export function buildRadar(radar: VizRadar[], statuses: readonly string[]): RadarSpoke[] {
  return radar.map((r, i) => ({
    module: r.module,
    angle: (i / radar.length) * Math.PI * 2,
    shares: Object.fromEntries(statuses.map((s) => [s, r.total > 0 ? (r.counts[s] ?? 0) / r.total : null])),
  }));
}

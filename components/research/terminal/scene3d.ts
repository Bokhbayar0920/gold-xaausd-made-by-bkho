/**
 * WebGL stage for the Research Terminal (three.js, loaded lazily by the terminal).
 * Draws only what lib/deep-viz-geometry.ts and lib/deep-viz.ts give it. Animation changes the camera, opacity and decoration;
 * it never changes a data height. Tooltips are built from the source payload by the caller, not read back from the mesh.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { VizPayload } from "@/lib/deep-viz";
import { RADAR_STATUSES } from "@/lib/deep-viz";
import { BAR_DIMS, SURFACE_DIMS, buildBars, buildRadar, buildSurface, niceTicks } from "@/lib/deep-viz-geometry";
import type { ChartId, Hit, Tx } from "@/lib/deep-terminal-text";
import { fmt, pairTfLabel } from "@/lib/deep-terminal-text";

export interface SceneSpec {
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
}
export interface StageHooks {
  onHover(hit: Hit | null): void;
  onPointer(clientX: number, clientY: number, inside: boolean): void;
  onSelect(hit: Hit | null): void;
  onFatal(reason: string): void;
}
export interface Stage {
  setSpec(spec: SceneSpec): void;
  setPlaying(p: boolean): void;
  setReduced(r: boolean): void;
  resetCamera(): void;
  resize(): void;
  dispose(): void;
}

const BLUE = 0x739cff, GOLD = 0xd4b77a, INK = 0x070a10;
const GROUP_COLOR: Record<string, number> = {
  book: 0xd4b77a, "book-note": 0xb89f6e, connection: 0x739cff, concept: 0x5878c4, evidence: 0xcfe3ff, index: 0x94a3b8, template: 0x52647f, conflict: 0xffb020, family: 0x8fd3d0,
};
const STATUS_COLOR: Record<string, number> = { ok: 0x739cff, partial: 0xd4b77a, missing: 0x7b8aa3, "withheld-terms": 0xcfe3ff };
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

interface LabelItem { text: string; pos: THREE.Vector3; cls: string }
const ROT = " rotate(-42deg)";
interface Fade { m: THREE.Material; base: number }
interface Content {
  group: THREE.Group;
  pick: THREE.Object3D[];
  hitOf(obj: THREE.Object3D, instanceId: number | undefined): Hit | null;
  labels: LabelItem[];
  fades: Fade[];
  clip?: THREE.Plane;
  clipRange: [number, number] | null;
  cam: { pos: [number, number, number]; target: [number, number, number]; maxPolar: number };
  animated: boolean;
  update(time: number, dt: number, playing: boolean): void;
  setHover(hit: Hit | null): void;
  setHighlight(row: number | null): void;
  setSelected(node: number | null): void;
  dispose(): void;
}
type Disposable = { dispose(): void };

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function lineMat(color: number, opacity: number, additive = false, clip?: THREE.Plane): { m: THREE.LineBasicMaterial; base: number } {
  const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  if (clip) m.clippingPlanes = [clip];
  return { m, base: opacity };
}
function rectLoop(w: number, d: number, y: number): THREE.BufferGeometry {
  return new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-w / 2, y, -d / 2), new THREE.Vector3(w / 2, y, -d / 2), new THREE.Vector3(w / 2, y, d / 2), new THREE.Vector3(-w / 2, y, d / 2)]);
}
function gridLines(w: number, d: number, nx: number, nz: number, y: number): THREE.BufferGeometry {
  const pts: number[] = [];
  for (let i = 0; i <= nx; i++) { const x = -w / 2 + (w * i) / nx; pts.push(x, y, -d / 2, x, y, d / 2); }
  for (let j = 0; j <= nz; j++) { const z = -d / 2 + (d * j) / nz; pts.push(-w / 2, y, z, w / 2, y, z); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

// ---------------- surface (market surface and volatility landscape) ----------------
function surfaceContent(spec: SceneSpec, glow: THREE.Texture): Content {
  const { viz, tx } = spec;
  const hm = viz.metrics.find((m) => m.id === spec.heightMetric)!;
  const cm = spec.colourMetric ? viz.metrics.find((m) => m.id === spec.colourMetric) ?? null : null;
  const nRows = spec.rows.length, nCols = viz.tfs.length;
  const mesh = buildSurface(hm, cm, spec.rows);
  const { width, depth, height } = SURFACE_DIMS;
  const clip = new THREE.Plane(new THREE.Vector3(-1, 0, 0), -width / 2 - 1);
  const group = new THREE.Group();
  const fades: Fade[] = [];
  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(x: T) => { disposables.push(x); return x; };
  const xOf = (r: number) => (nRows > 1 ? (r / (nRows - 1) - 0.5) * width : 0);
  const zOf = (c: number) => (nCols > 1 ? (c / (nCols - 1) - 0.5) * depth : 0);

  const grid = lineMat(BLUE, 0.16, true);
  group.add(new THREE.LineSegments(track(gridLines(width + 1.2, depth + 1.2, Math.min(nRows + 1, 20), nCols + 1, 0)), grid.m)); fades.push(grid);
  const frame = lineMat(BLUE, 0.5, true);
  group.add(new THREE.LineLoop(track(rectLoop(width + 1.2, depth + 1.2, 0)), frame.m)); fades.push(frame);

  const geo = track(new THREE.BufferGeometry());
  geo.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(mesh.colors, 3));
  geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geo.computeVertexNormals();
  const faceMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.12, transparent: true, opacity: 0.88, clippingPlanes: [clip] }));
  group.add(new THREE.Mesh(geo, faceMat)); fades.push({ m: faceMat, base: 0.88 });

  const lp: number[] = [];
  for (const [a, b] of mesh.links) lp.push(mesh.positions[a * 3], mesh.positions[a * 3 + 1], mesh.positions[a * 3 + 2], mesh.positions[b * 3], mesh.positions[b * 3 + 1], mesh.positions[b * 3 + 2]);
  const lg = track(new THREE.BufferGeometry());
  lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
  const wire = lineMat(0xbcd0ff, 0.45, true, clip);
  group.add(new THREE.LineSegments(lg, wire.m)); fades.push(wire);

  const n = mesh.cells.length;
  const m4 = new THREE.Matrix4();
  const coreMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, clippingPlanes: [clip] }));
  const cores = new THREE.InstancedMesh(track(new THREE.SphereGeometry(0.07, 12, 10)), coreMat, Math.max(1, n));
  cores.count = n;
  for (let i = 0; i < n; i++) {
    m4.makeTranslation(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]);
    cores.setMatrixAt(i, m4);
    cores.setColorAt(i, new THREE.Color(Math.min(1, mesh.colors[i * 3] + 0.35), Math.min(1, mesh.colors[i * 3 + 1] + 0.35), Math.min(1, mesh.colors[i * 3 + 2] + 0.35)));
  }
  cores.instanceMatrix.needsUpdate = true;
  if (cores.instanceColor) cores.instanceColor.needsUpdate = true;
  cores.computeBoundingSphere();
  group.add(cores); fades.push({ m: coreMat, base: 0.95 });
  const pg = track(new THREE.BufferGeometry());
  pg.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  pg.setAttribute("color", new THREE.BufferAttribute(mesh.colors, 3));
  const pm = track(new THREE.PointsMaterial({ map: glow, size: 0.5, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, clippingPlanes: [clip] }));
  group.add(new THREE.Points(pg, pm)); fades.push({ m: pm, base: 0.85 });

  // holes: hollow rings on the floor, never filled
  const holeGeo = track(new THREE.RingGeometry(0.1, 0.14, 24));
  holeGeo.rotateX(-Math.PI / 2);
  const holeMat = track(new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  const holes = new THREE.InstancedMesh(holeGeo, holeMat, Math.max(1, mesh.holes.length));
  holes.count = mesh.holes.length;
  const holePick = new THREE.InstancedMesh(track(new THREE.CylinderGeometry(0.28, 0.28, 0.4, 10)), track(new THREE.MeshBasicMaterial({ visible: false })), Math.max(1, mesh.holes.length));
  holePick.count = mesh.holes.length;
  mesh.holes.forEach(([r, c], i) => { m4.makeTranslation(xOf(r), 0.03, zOf(c)); holes.setMatrixAt(i, m4); m4.makeTranslation(xOf(r), 0.1, zOf(c)); holePick.setMatrixAt(i, m4); });
  holes.instanceMatrix.needsUpdate = true; holePick.instanceMatrix.needsUpdate = true;
  holePick.computeBoundingSphere();
  group.add(holes, holePick); fades.push({ m: holeMat, base: 0.55 });

  if (mesh.zeroY !== null) {
    const z0 = lineMat(GOLD, 0.6, true);
    group.add(new THREE.LineLoop(track(rectLoop(width + 1.2, depth + 1.2, mesh.zeroY)), z0.m)); fades.push(z0);
  }

  const stripGeo = track(new THREE.PlaneGeometry(0.34, depth + 1.2));
  stripGeo.rotateX(-Math.PI / 2);
  const stripMat = track(new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide }));
  const strip = new THREE.Mesh(stripGeo, stripMat);
  strip.position.y = 0.012; strip.visible = false;
  group.add(strip); fades.push({ m: stripMat, base: 0.38 });
  const setHighlight = (row: number | null) => {
    const r = row === null ? -1 : spec.rows.indexOf(row);
    strip.visible = r >= 0;
    if (r >= 0) strip.position.x = xOf(r);
  };
  setHighlight(spec.highlight);

  const labels: LabelItem[] = [];
  viz.tfs.forEach((tf, c) => labels.push({ text: tf, pos: new THREE.Vector3(width / 2 + 1.1, 0, zOf(c)), cls: "dr3d-label" }));
  labels.push({ text: tx.axes.timeframe, pos: new THREE.Vector3(width / 2 + 0.9, 0, -depth / 2 - 0.75), cls: "dr3d-label dr3d-axis" });
  spec.rows.forEach((src, r) => labels.push({ text: viz.anchors[src].date.slice(2), pos: new THREE.Vector3(xOf(r), 0, depth / 2 + 0.75), cls: "dr3d-label dr3d-small dr3d-rot" }));
  labels.push({ text: tx.axes.anchor, pos: new THREE.Vector3(0, 0, depth / 2 + 2.45), cls: "dr3d-label dr3d-axis" });
  const ticks = niceTicks(hm.lo, hm.hi, 4);
  const tickPos = (v: number) => ((v - hm.lo) / (hm.hi - hm.lo)) * height;
  const axisX = -width / 2 - 0.6, axisZ = -depth / 2 - 0.6;
  const tickPts: number[] = [axisX, 0, axisZ, axisX, height, axisZ];
  for (const t of ticks) {
    labels.push({ text: fmt(t, 3), pos: new THREE.Vector3(axisX + 0.1, tickPos(t), axisZ), cls: "dr3d-label dr3d-small dr3d-left" });
    tickPts.push(axisX - 0.08, tickPos(t), axisZ, axisX + 0.08, tickPos(t), axisZ);
  }
  const tg = track(new THREE.BufferGeometry());
  tg.setAttribute("position", new THREE.Float32BufferAttribute(tickPts, 3));
  const tl = lineMat(0xbcd0ff, 0.6, false);
  group.add(new THREE.LineSegments(tg, tl.m)); fades.push(tl);
  labels.push({ text: tx.metrics[hm.id], pos: new THREE.Vector3(axisX + 0.1, height + 0.45, axisZ), cls: "dr3d-label dr3d-axis dr3d-left" });

  const chart = spec.chart === "volatility" ? "volatility" : "surface";
  const hitOf = (obj: THREE.Object3D, id: number | undefined): Hit | null => {
    if (id === undefined) return null;
    if (obj === cores) { const [r, c] = mesh.cells[id]; return { chart, row: spec.rows[r], col: c }; }
    if (obj === holePick) { const [r, c] = mesh.holes[id]; return { chart, row: spec.rows[r], col: c }; }
    return null;
  };
  return {
    group, pick: [cores, holePick], hitOf, labels, fades, clip, clipRange: [-width / 2 - 1, width / 2 + 1.2],
    cam: { pos: [3.2, 6.6, 12.4], target: [0, 0.8, 0.3], maxPolar: Math.PI * 0.495 },
    animated: false,
    update() {}, setHover() {}, setHighlight, setSelected() {},
    dispose() { disposables.forEach((d) => d.dispose()); cores.dispose(); holes.dispose(); holePick.dispose(); },
  };
}

// ---------------- correlation bars ----------------
function barsContent(spec: SceneSpec): Content {
  const { viz, tx } = spec;
  const rows = viz.corr[spec.corrAnchor];
  const cells = buildBars(rows);
  const group = new THREE.Group();
  const fades: Fade[] = [];
  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(x: T) => { disposables.push(x); return x; };
  const pitch = BAR_DIMS.size + BAR_DIMS.gap;
  const W = pitch * 3 + 0.4, D = pitch * rows.length + 0.4;
  const g1 = lineMat(BLUE, 0.18, true);
  group.add(new THREE.LineSegments(track(gridLines(W, D, 3, rows.length, 0)), g1.m)); fades.push(g1);
  const f1 = lineMat(BLUE, 0.55, true);
  group.add(new THREE.LineLoop(track(rectLoop(W, D, 0)), f1.m)); fades.push(f1);
  for (const sgn of [1, -1]) { const lim = lineMat(GOLD, 0.28, true); group.add(new THREE.LineLoop(track(rectLoop(W, D, sgn * BAR_DIMS.height)), lim.m)); fades.push(lim); }
  const boxGeo = track(new THREE.BoxGeometry(BAR_DIMS.size, 1, BAR_DIMS.size));
  const edgeGeo = track(new THREE.EdgesGeometry(boxGeo));
  const ringGeo = track(new THREE.TorusGeometry(BAR_DIMS.size * 0.46, 0.035, 8, 36));
  ringGeo.rotateX(Math.PI / 2);
  const ringMat = track(new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.95 }));
  fades.push({ m: ringMat, base: 0.95 });
  const pick: THREE.Object3D[] = [];
  const cellOf = new Map<THREE.Object3D, Hit>();
  for (const cell of cells) {
    const w = rows[cell.row].windows[cell.col];
    const hit: Hit = { chart: "correlation", row: cell.row, col: cell.col };
    if (w) {
      const t = w.corr;
      const rgb: [number, number, number] = t < 0 ? [0.1 + 0.73 * -t, 0.13 + 0.59 * -t, 0.2 + 0.28 * -t] : [0.1 + 0.35 * t, 0.13 + 0.48 * t, 0.2 + 0.8 * t];
      const col = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2]);
      const mat = track(new THREE.MeshStandardMaterial({ color: col, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.92, emissive: col, emissiveIntensity: 0.25 }));
      fades.push({ m: mat, base: 0.92 });
      const bar = new THREE.Mesh(boxGeo, mat);
      bar.scale.y = Math.max(Math.abs(cell.height), 0.02);
      bar.position.set(cell.x, cell.height / 2, cell.z);
      group.add(bar); pick.push(bar); cellOf.set(bar, hit);
      if (w.previous !== null) {
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(cell.x, w.previous * BAR_DIMS.height, cell.z);
        group.add(ring);
      }
    } else {
      const lm = track(new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55 }));
      const outline = new THREE.LineSegments(edgeGeo, lm);
      outline.scale.y = 0.3; outline.position.set(cell.x, 0.15, cell.z);
      group.add(outline); fades.push({ m: lm, base: 0.55 });
      const hitMesh = new THREE.Mesh(boxGeo, track(new THREE.MeshBasicMaterial({ visible: false })));
      hitMesh.scale.y = 0.6; hitMesh.position.set(cell.x, 0.3, cell.z);
      group.add(hitMesh); pick.push(hitMesh); cellOf.set(hitMesh, hit);
    }
  }
  const labels: LabelItem[] = [];
  [20, 60, 250].forEach((w, c) => labels.push({ text: tx.axes.bars(w), pos: new THREE.Vector3((c - 1) * pitch, 0, D / 2 + 0.6), cls: "dr3d-label" }));
  labels.push({ text: tx.axes.window, pos: new THREE.Vector3(0, 0, D / 2 + 1.2), cls: "dr3d-label dr3d-axis" });
  rows.forEach((r, i) => labels.push({ text: pairTfLabel(r.tf), pos: new THREE.Vector3(-W / 2 - 0.7, 0, (i - (rows.length - 1) / 2) * pitch), cls: "dr3d-label" }));
  labels.push({ text: tx.axes.pairTf, pos: new THREE.Vector3(-W / 2 - 0.9, 0, -D / 2 - 0.5), cls: "dr3d-label dr3d-axis" });
  for (const v of [-1, 0, 1]) labels.push({ text: String(v), pos: new THREE.Vector3(W / 2 + 0.5, v * BAR_DIMS.height, -D / 2), cls: "dr3d-label dr3d-small dr3d-left" });
  return {
    group, pick, hitOf: (obj) => cellOf.get(obj) ?? null, labels, fades, clipRange: null,
    cam: { pos: [6.2, 6.6, 9.2], target: [0, 0.3, 0], maxPolar: Math.PI * 0.75 },
    animated: false, update() {}, setHover() {}, setHighlight() {}, setSelected() {},
    dispose() { disposables.forEach((d) => d.dispose()); },
  };
}

// ---------------- knowledge network ----------------
function networkContent(spec: SceneSpec, glow: THREE.Texture): Content {
  const { viz } = spec;
  const K = viz.knowledge;
  const hidden = new Set(spec.hiddenGroups);
  const R = 2.9;
  const visibleIds = K.nodes.filter((n) => !hidden.has(n.group)).map((n) => n.id);
  const slot = new Map<number, number>();
  visibleIds.forEach((id, i) => slot.set(id, i));
  const edges = K.edges.filter((e) => slot.has(e.a) && slot.has(e.b));
  const group = new THREE.Group();
  const fades: Fade[] = [];
  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(x: T) => { disposables.push(x); return x; };
  const P = (id: number) => { const p = K.nodes[id].pos; return new THREE.Vector3(p[0] * R, p[1] * R, p[2] * R); };
  const baseScale = (id: number) => 0.045 + 0.011 * Math.sqrt(K.nodes[id].degree);

  const nodeMat = track(new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.25, transparent: true, opacity: 0.95, emissive: 0xffffff, emissiveIntensity: 0.35 }));
  const inst = new THREE.InstancedMesh(track(new THREE.SphereGeometry(1, 14, 12)), nodeMat, Math.max(1, visibleIds.length));
  inst.count = visibleIds.length;
  fades.push({ m: nodeMat, base: 0.95 });
  const baseCol = visibleIds.map((id) => new THREE.Color(GROUP_COLOR[K.nodes[id].group] ?? BLUE));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  const setNode = (slotIx: number, scale: number) => { m4.compose(P(visibleIds[slotIx]), q, sc.setScalar(scale)); inst.setMatrixAt(slotIx, m4); };
  visibleIds.forEach((id, i) => { setNode(i, baseScale(id)); inst.setColorAt(i, baseCol[i]); });
  inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  group.add(inst);

  const hp = new Float32Array(visibleIds.length * 3), hc = new Float32Array(visibleIds.length * 3);
  visibleIds.forEach((id, i) => { const p = P(id); hp.set([p.x, p.y, p.z], i * 3); const c = baseCol[i]; hc.set([c.r, c.g, c.b], i * 3); });
  const hg = track(new THREE.BufferGeometry());
  hg.setAttribute("position", new THREE.BufferAttribute(hp, 3)); hg.setAttribute("color", new THREE.BufferAttribute(hc, 3));
  const hmat = track(new THREE.PointsMaterial({ map: glow, size: 0.42, vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  group.add(new THREE.Points(hg, hmat)); fades.push({ m: hmat, base: 0.55 });

  const linkPts: number[] = [], namePts: number[] = [];
  for (const e of edges) { const a = P(e.a), b = P(e.b); (e.kind === "names" ? namePts : linkPts).push(a.x, a.y, a.z, b.x, b.y, b.z); }
  const mk = (pts: number[], color: number, opacity: number) => {
    const g = track(new THREE.BufferGeometry()); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const l = lineMat(color, opacity, true); group.add(new THREE.LineSegments(g, l.m)); fades.push(l); return l;
  };
  const linkLine = mk(linkPts, BLUE, 0.1);
  mk(namePts, GOLD, 0.85);
  const focusGeo = track(new THREE.BufferGeometry());
  focusGeo.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
  const focusLine = lineMat(0xffffff, 0.8, true);
  group.add(new THREE.LineSegments(focusGeo, focusLine.m)); fades.push(focusLine);

  const flowEdges = edges.filter((e) => e.kind === "names");
  const flowCap = 200;
  const fp = new Float32Array(flowCap * 3);
  const fg = track(new THREE.BufferGeometry());
  fg.setAttribute("position", new THREE.BufferAttribute(fp, 3));
  fg.setDrawRange(0, 0);
  const fm = track(new THREE.PointsMaterial({ map: glow, size: 0.16, color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
  const flowPoints = new THREE.Points(fg, fm);
  flowPoints.frustumCulled = false;
  group.add(flowPoints); fades.push({ m: fm, base: 0.95 });

  const adj = new Map<number, number[]>();
  for (const e of edges) { (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push(e.b); (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push(e.a); }
  let hover: number | null = null;
  let selected: number | null = spec.selectedNode;
  let flowList: [THREE.Vector3, THREE.Vector3][] = [];
  const recolour = () => {
    const f = hover ?? selected;
    const near = new Set<number>(f === null ? [] : [f, ...(adj.get(f) ?? [])]);
    visibleIds.forEach((id, i) => {
      const c = baseCol[i].clone();
      if (f !== null) { if (id === f) c.lerp(new THREE.Color(0xffffff), 0.55); else if (!near.has(id)) c.multiplyScalar(0.22); }
      inst.setColorAt(i, c);
    });
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    const pts: number[] = [];
    flowList = flowEdges.map((e) => [P(e.a), P(e.b)] as [THREE.Vector3, THREE.Vector3]);
    if (f !== null) for (const e of edges) if (e.a === f || e.b === f) { const a = P(e.a), b = P(e.b); pts.push(a.x, a.y, a.z, b.x, b.y, b.z); if (flowList.length < flowCap) flowList.push([a, b]); }
    focusGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    linkLine.m.opacity = linkLine.base * (f === null ? 1 : 0.35);
  };
  recolour();

  const labels: LabelItem[] = [];
  for (const id of visibleIds) {
    const n = K.nodes[id];
    if (n.group === "book") labels.push({ text: n.label.split(" - ")[0], pos: P(id).add(new THREE.Vector3(0, 0.2, 0)), cls: "dr3d-label dr3d-book" });
    else if (n.group === "conflict") labels.push({ text: n.label.split("-")[0], pos: P(id).add(new THREE.Vector3(0, 0.18, 0)), cls: "dr3d-label dr3d-conflict" });
  }
  const hitOf = (obj: THREE.Object3D, id: number | undefined): Hit | null => (obj === inst && id !== undefined ? { chart: "knowledge", node: visibleIds[id] } : null);
  return {
    group, pick: [inst], hitOf, labels, fades, clipRange: null,
    cam: { pos: [0.6, 1.8, 11.4], target: [0, 0, 0], maxPolar: Math.PI },
    animated: true,
    update(time, _dt, playing) {
      if (!playing) return;
      for (let i = 0; i < visibleIds.length; i++) setNode(i, baseScale(visibleIds[i]) * (1 + 0.1 * Math.sin(time * 1.6 + i * 0.7)));
      inst.instanceMatrix.needsUpdate = true;
      const n = Math.min(flowList.length, flowCap);
      for (let i = 0; i < n; i++) { v3.lerpVectors(flowList[i][0], flowList[i][1], (time * 0.35 + i * 0.173) % 1); fp[i * 3] = v3.x; fp[i * 3 + 1] = v3.y; fp[i * 3 + 2] = v3.z; }
      fg.setDrawRange(0, n);
      (fg.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    },
    setHover(h) { const next = h && h.chart === "knowledge" ? h.node : null; if (next !== hover) { hover = next; recolour(); } },
    setHighlight() {},
    setSelected(node) { if (node !== selected) { selected = node; recolour(); } },
    dispose() { disposables.forEach((d) => d.dispose()); inst.dispose(); },
  };
}

// ---------------- coverage radar ----------------
function radarContent(spec: SceneSpec, glow: THREE.Texture): Content {
  const { viz, tx } = spec;
  const spokes = buildRadar(viz.radar, RADAR_STATUSES);
  const R = 3.1;
  const group = new THREE.Group();
  const fades: Fade[] = [];
  const disposables: Disposable[] = [];
  const track = <T extends Disposable>(x: T) => { disposables.push(x); return x; };
  const at = (angle: number, r: number, y: number) => new THREE.Vector3(Math.sin(angle) * r, y, -Math.cos(angle) * r);
  for (const frac of [0.25, 0.5, 0.75, 1]) {
    const pts = Array.from({ length: 96 }, (_, i) => at((i / 96) * Math.PI * 2, R * frac, 0));
    const l = lineMat(BLUE, frac === 1 ? 0.55 : 0.22, true);
    group.add(new THREE.LineLoop(track(new THREE.BufferGeometry().setFromPoints(pts)), l.m)); fades.push(l);
  }
  const sp: number[] = [];
  for (const s of spokes) { const p = at(s.angle, R, 0); sp.push(0, 0, 0, p.x, p.y, p.z); }
  const spg = track(new THREE.BufferGeometry()); spg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
  const spl = lineMat(BLUE, 0.3, true);
  group.add(new THREE.LineSegments(spg, spl.m)); fades.push(spl);

  const dotMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }));
  const dots = new THREE.InstancedMesh(track(new THREE.SphereGeometry(0.085, 14, 12)), dotMat, spokes.length * RADAR_STATUSES.length);
  fades.push({ m: dotMat, base: 0.95 });
  const dotHit: Hit[] = [];
  const m4 = new THREE.Matrix4();
  const glowPos: number[] = [], glowCol: number[] = [];
  RADAR_STATUSES.forEach((status, si) => {
    const y = 0.02 + si * 0.16;
    const pts = spokes.map((s) => at(s.angle, (s.shares[status] ?? 0) * R, y));
    const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
    const geo = track(new THREE.ShapeGeometry(shape));
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, y, 0);
    const color = new THREE.Color(STATUS_COLOR[status]);
    const fill = track(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    group.add(new THREE.Mesh(geo, fill)); fades.push({ m: fill, base: 0.16 });
    const edge = lineMat(STATUS_COLOR[status], 0.95, true);
    group.add(new THREE.LineLoop(track(new THREE.BufferGeometry().setFromPoints(pts)), edge.m)); fades.push(edge);
    spokes.forEach((_s, mi) => {
      const i = si * spokes.length + mi;
      m4.makeTranslation(pts[mi].x, pts[mi].y, pts[mi].z); dots.setMatrixAt(i, m4);
      dots.setColorAt(i, color);
      dotHit[i] = { chart: "radar", module: mi, status };
      glowPos.push(pts[mi].x, pts[mi].y, pts[mi].z); glowCol.push(color.r, color.g, color.b);
    });
  });
  dots.instanceMatrix.needsUpdate = true; if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
  dots.computeBoundingSphere();
  group.add(dots);
  const gg = track(new THREE.BufferGeometry());
  gg.setAttribute("position", new THREE.Float32BufferAttribute(glowPos, 3)); gg.setAttribute("color", new THREE.Float32BufferAttribute(glowCol, 3));
  const gm = track(new THREE.PointsMaterial({ map: glow, size: 0.45, vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
  group.add(new THREE.Points(gg, gm)); fades.push({ m: gm, base: 0.8 });
  const labels: LabelItem[] = spokes.map((s) => ({ text: tx.modules[s.module], pos: at(s.angle, R + 0.45, 0), cls: "dr3d-label" }));
  for (const frac of [0.25, 0.5, 0.75, 1]) labels.push({ text: `${frac * 100}%`, pos: at(Math.PI / spokes.length, R * frac, 0), cls: "dr3d-label dr3d-small" });
  return {
    group, pick: [dots], hitOf: (obj, id) => (obj === dots && id !== undefined ? dotHit[id] : null), labels, fades, clipRange: null,
    cam: { pos: [0.2, 8.2, 8.0], target: [0, 0, 0.2], maxPolar: Math.PI * 0.495 },
    animated: false, update() {}, setHover() {}, setHighlight() {}, setSelected() {},
    dispose() { disposables.forEach((d) => d.dispose()); dots.dispose(); },
  };
}

// ---------------- the stage ----------------
const NOOP_STAGE: Stage = { setSpec() {}, setPlaying() {}, setReduced() {}, resetCamera() {}, resize() {}, dispose() {} };

export function createStage(host: HTMLElement, hooks: StageHooks, opts: { reducedMotion: boolean; playing: boolean }): Stage {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    hooks.onFatal("webgl");
    return NOOP_STAGE;
  }
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
  renderer.localClippingEnabled = true;
  renderer.setClearColor(INK, 0);
  const canvas = renderer.domElement;
  canvas.className = "dr3d-canvas";
  canvas.setAttribute("aria-hidden", "true");
  host.appendChild(canvas);
  const labelLayer = document.createElement("div");
  labelLayer.className = "dr3d-labels";
  labelLayer.setAttribute("aria-hidden", "true");
  host.appendChild(labelLayer);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(INK, 0.022);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  const root = new THREE.Group();
  scene.add(root);
  scene.add(new THREE.AmbientLight(0x8aa4ff, 0.75));
  const key = new THREE.DirectionalLight(0xffe2a8, 1.5); key.position.set(6, 10, 7); scene.add(key);
  const rim = new THREE.DirectionalLight(0x5f8bff, 1.1); rim.position.set(-8, 4, -6); scene.add(rim);
  const glow = glowTexture();

  // decoration: drifting particles (not data)
  const PN = 240;
  const pp = new Float32Array(PN * 3);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < PN; i++) { pp[i * 3] = (rnd() - 0.5) * 26; pp[i * 3 + 1] = rnd() * 9 - 1; pp[i * 3 + 2] = (rnd() - 0.5) * 26; }
  const pgeo = new THREE.BufferGeometry(); pgeo.setAttribute("position", new THREE.BufferAttribute(pp, 3));
  const pmat = new THREE.PointsMaterial({ map: glow, size: 0.22, color: 0x9bb4ff, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
  const particles = new THREE.Points(pgeo, pmat);
  particles.frustumCulled = false;
  scene.add(particles);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  // OrbitControls sets touch-action: none inline, which traps a one-finger vertical swipe on touch screens: let the page scroll vertically there (horizontal drag still rotates, two-finger pinch still zooms).
  if (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches) canvas.style.touchAction = "pan-y";
  controls.screenSpacePanning = true; controls.minDistance = 3; controls.maxDistance = 32;
  controls.autoRotateSpeed = 0.7;

  let reduced = opts.reducedMotion, playing = opts.playing && !opts.reducedMotion;
  let visible = true, disposed = false, raf = 0, last = performance.now(), time = 0;
  let specKey = "", lastChart: ChartId | null = null;
  let cur: Content | null = null, curLabels: HTMLElement[] = [];
  let prev: { c: Content; els: HTMLElement[]; t: number } | null = null;
  let reveal = 1, revealDone = true;
  let camTween: { t: number; dur: number; p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3 } | null = null;
  let interacting = false, lastInteract = -1e9;
  const pointer = { x: 0, y: 0, cx: 0, cy: 0, inside: false, dirty: false };
  let hoverHit: Hit | null = null;
  const parallax = { x: 0, y: 0 };
  const raycaster = new THREE.Raycaster();
  let frames = 0, fpsT = performance.now(), fpsN = 0;
  const v = new THREE.Vector3();

  const sameHit = (a: Hit | null, b: Hit | null) => JSON.stringify(a) === JSON.stringify(b);
  const clearLabels = (els: HTMLElement[]) => els.forEach((e) => e.remove());
  const makeLabels = (c: Content): HTMLElement[] => c.labels.map((l) => { const el = document.createElement("span"); el.className = l.cls; el.textContent = l.text; el.style.opacity = "0"; labelLayer.appendChild(el); return el; });
  const setAlpha = (c: Content, els: HTMLElement[], a: number) => { for (const f of c.fades) { f.m.opacity = f.base * a; f.m.transparent = true; } for (const e of els) e.style.opacity = String(a); };
  const dropPrev = () => { if (prev) { root.remove(prev.c.group); prev.c.dispose(); clearLabels(prev.els); prev = null; } };

  function size() {
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function invalidate() { if (!raf && visible && !disposed) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function flyTo(c: Content, instant: boolean) {
    const p1 = new THREE.Vector3(...c.cam.pos), t1 = new THREE.Vector3(...c.cam.target);
    // narrow screens need more distance to keep the whole chart in view
    p1.sub(t1).multiplyScalar(Math.max(1, 1.42 / camera.aspect)).add(t1);
    controls.maxPolarAngle = c.cam.maxPolar;
    if (instant || reduced) { camera.position.copy(p1); controls.target.copy(t1); camTween = null; camera.lookAt(t1); controls.update(); }
    else camTween = { t: 0, dur: 1.1, p0: camera.position.clone(), t0: controls.target.clone(), p1, t1 };
  }
  function pickAt(): Hit | null {
    if (!cur || !revealDone || !pointer.inside) return null;
    const r = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((pointer.cx - r.left) / r.width) * 2 - 1, -((pointer.cy - r.top) / r.height) * 2 + 1), camera);
    for (const h of raycaster.intersectObjects(cur.pick, false)) { const hit = cur.hitOf(h.object, h.instanceId); if (hit) return hit; }
    return null;
  }

  function frame(now: number) {
    raf = 0;
    if (disposed || !visible) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now; time += dt;
    let active = false;
    if (camTween) { camTween.t += dt / camTween.dur; const k = ease(Math.min(1, camTween.t)); camera.position.lerpVectors(camTween.p0, camTween.p1, k); controls.target.lerpVectors(camTween.t0, camTween.t1, k); if (camTween.t >= 1) camTween = null; active = true; }
    if (cur && reveal < 1) {
      reveal = Math.min(1, reveal + dt / 1.15); active = true;
      const k = easeOut(reveal);
      if (cur.clip && cur.clipRange) cur.clip.constant = cur.clipRange[0] + (cur.clipRange[1] - cur.clipRange[0]) * k;
      setAlpha(cur, curLabels, Math.min(1, k * 1.6));
      if (reveal >= 1) { revealDone = true; if (cur.clip && cur.clipRange) cur.clip.constant = cur.clipRange[1] + 5; setAlpha(cur, curLabels, 1); }
    }
    if (prev) { prev.t += dt / 0.45; setAlpha(prev.c, prev.els, Math.max(0, 1 - prev.t)); active = true; if (prev.t >= 1) dropPrev(); }
    controls.autoRotate = playing && !reduced && !interacting && now - lastInteract > 3500;
    if (controls.update(dt)) active = true;
    if (cur) { cur.update(time, dt, playing && !reduced); if (cur.animated && playing && !reduced) active = true; }
    if (playing && !reduced) {
      particles.rotation.y += dt * 0.025; particles.position.y = Math.sin(time * 0.3) * 0.12;
      const tx2 = interacting || !pointer.inside ? 0 : pointer.y * 0.05, ty2 = interacting || !pointer.inside ? 0 : pointer.x * 0.09;
      parallax.x += (tx2 - parallax.x) * Math.min(1, dt * 3); parallax.y += (ty2 - parallax.y) * Math.min(1, dt * 3);
      root.rotation.x = parallax.x; root.rotation.y = parallax.y;
      active = true;
    } else if (root.rotation.x !== 0 || root.rotation.y !== 0) { root.rotation.set(0, 0, 0); parallax.x = parallax.y = 0; active = true; }
    if (pointer.dirty) {
      pointer.dirty = false;
      const h = pickAt();
      if (!sameHit(h, hoverHit)) { hoverHit = h; cur?.setHover(h); hooks.onHover(h); canvas.style.cursor = h ? "pointer" : "grab"; }
    }
    root.updateMatrixWorld();
    renderer.render(scene, camera);
    frames++; fpsN++;
    if (now - fpsT > 1000) { host.dataset.fps = String(Math.round((fpsN * 1000) / (now - fpsT))); host.dataset.frames = String(frames); fpsT = now; fpsN = 0; }
    const w = host.clientWidth, h = host.clientHeight;
    const place = (c: Content, els: HTMLElement[]) => c.labels.forEach((l, i) => {
      v.copy(l.pos).applyMatrix4(root.matrixWorld).project(camera);
      const el = els[i];
      if (v.z > 1 || v.z < -1) { el.style.visibility = "hidden"; return; }
      el.style.visibility = "visible";
      el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px) translate(-50%, -50%)${el.classList.contains("dr3d-rot") ? ROT : ""}`;
    });
    if (cur) place(cur, curLabels);
    if (prev) place(prev.c, prev.els);
    if (active || (playing && !reduced)) invalidate();
  }

  let down: { x: number; y: number; t: number } | null = null;
  const onMove = (e: PointerEvent) => {
    pointer.cx = e.clientX; pointer.cy = e.clientY; pointer.inside = true;
    const r = canvas.getBoundingClientRect(); pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1; pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1;
    pointer.dirty = true; hooks.onPointer(e.clientX, e.clientY, true); invalidate();
  };
  const onLeave = () => { pointer.inside = false; pointer.dirty = true; hooks.onPointer(0, 0, false); invalidate(); };
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = (e: PointerEvent) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dur = performance.now() - down.t;
    down = null;
    if (moved < 6 && dur < 450) {
      pointer.cx = e.clientX; pointer.cy = e.clientY; pointer.inside = true;
      const h = pickAt();
      hoverHit = h; cur?.setHover(h); hooks.onHover(h); hooks.onSelect(h); hooks.onPointer(e.clientX, e.clientY, true); invalidate();
    }
  };
  canvas.addEventListener("pointermove", onMove); canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointerdown", onDown); canvas.addEventListener("pointerup", onUp);
  canvas.style.cursor = "grab";
  const onChange = () => invalidate();
  const onStart = () => { interacting = true; camTween = null; invalidate(); };
  const onEnd = () => { interacting = false; lastInteract = performance.now(); invalidate(); };
  controls.addEventListener("change", onChange); controls.addEventListener("start", onStart); controls.addEventListener("end", onEnd);
  const onLost = (e: Event) => { e.preventDefault(); hooks.onFatal("context-lost"); };
  canvas.addEventListener("webglcontextlost", onLost);

  const ro = new ResizeObserver(() => { size(); invalidate(); });
  ro.observe(host);
  const io = new IntersectionObserver((entries) => { visible = entries.some((e) => e.isIntersecting) && !document.hidden; if (visible) invalidate(); }, { threshold: 0.01 });
  io.observe(host);
  const onVis = () => { visible = !document.hidden; if (visible) invalidate(); };
  document.addEventListener("visibilitychange", onVis);
  size();

  function build(s: SceneSpec): Content {
    if (s.chart === "surface" || s.chart === "volatility") return surfaceContent(s, glow);
    if (s.chart === "correlation") return barsContent(s);
    if (s.chart === "knowledge") return networkContent(s, glow);
    return radarContent(s, glow);
  }
  const keyOf = (s: SceneSpec) => [s.chart, s.heightMetric, s.colourMetric, s.rows.join(","), s.corrAnchor, s.hiddenGroups.join(","), s.tx.terminal].join("|");

  return {
    setSpec(next) {
      const k = keyOf(next);
      if (k === specKey && cur) { cur.setHighlight(next.highlight); cur.setSelected(next.selectedNode); invalidate(); return; }
      const chartChanged = lastChart !== next.chart;
      const first = cur === null;
      specKey = k; lastChart = next.chart;
      dropPrev();
      if (cur) prev = { c: cur, els: curLabels, t: 0 };
      cur = build(next);
      cur.setHighlight(next.highlight); cur.setSelected(next.selectedNode);
      root.add(cur.group);
      curLabels = makeLabels(cur);
      hoverHit = null; hooks.onHover(null);
      if (reduced) {
        dropPrev(); reveal = 1; revealDone = true; setAlpha(cur, curLabels, 1);
        if (cur.clip && cur.clipRange) cur.clip.constant = cur.clipRange[1] + 5;
      } else {
        reveal = 0; revealDone = false; setAlpha(cur, curLabels, 0);
        if (cur.clip && cur.clipRange) cur.clip.constant = cur.clipRange[0];
      }
      if (chartChanged) flyTo(cur, first);
      invalidate();
    },
    setPlaying(p) { playing = p && !reduced; invalidate(); },
    setReduced(r) { reduced = r; if (r) playing = false; invalidate(); },
    resetCamera() { if (cur) flyTo(cur, false); invalidate(); },
    resize() { size(); invalidate(); },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", onVis);
      canvas.removeEventListener("pointermove", onMove); canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown); canvas.removeEventListener("pointerup", onUp); canvas.removeEventListener("webglcontextlost", onLost);
      controls.removeEventListener("change", onChange); controls.removeEventListener("start", onStart); controls.removeEventListener("end", onEnd);
      controls.dispose();
      if (cur) { root.remove(cur.group); cur.dispose(); }
      dropPrev();
      pgeo.dispose(); pmat.dispose(); glow.dispose();
      renderer.setAnimationLoop(null);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove(); labelLayer.remove();
    },
  };
}

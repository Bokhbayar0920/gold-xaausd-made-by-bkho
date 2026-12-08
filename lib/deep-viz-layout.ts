/**
 * Deterministic 3D force layout for the Knowledge Network.
 * Positions are presentation only: nearness has no meaning beyond "linked notes are pulled together".
 * Same input always gives the same output (seeded), so the page is reproducible.
 */
export type Vec3 = [number, number, number];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function forceLayout(n: number, pairs: [number, number][], seed = 20261209, iterations = 260): Vec3[] {
  const rnd = mulberry32(seed);
  const pos: Vec3[] = Array.from({ length: n }, () => [(rnd() - 0.5) * 2, (rnd() - 0.5) * 2, (rnd() - 0.5) * 2] as Vec3);
  if (n < 2) return pos.map(() => [0, 0, 0] as Vec3);
  const k = Math.cbrt(8 / n);
  const dx = new Float64Array(n), dy = new Float64Array(n), dz = new Float64Array(n);
  for (let it = 0; it < iterations; it++) {
    dx.fill(0); dy.fill(0); dz.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let x = pos[i][0] - pos[j][0], y = pos[i][1] - pos[j][1], z = pos[i][2] - pos[j][2];
        let d2 = x * x + y * y + z * z;
        if (d2 < 1e-6) { x = rnd() - 0.5; y = rnd() - 0.5; z = rnd() - 0.5; d2 = x * x + y * y + z * z + 1e-3; }
        const f = (k * k * 9) / d2;
        dx[i] += x * f; dy[i] += y * f; dz[i] += z * f;
        dx[j] -= x * f; dy[j] -= y * f; dz[j] -= z * f;
      }
    }
    for (const [a, b] of pairs) {
      const x = pos[a][0] - pos[b][0], y = pos[a][1] - pos[b][1], z = pos[a][2] - pos[b][2];
      const d = Math.sqrt(x * x + y * y + z * z) + 1e-6;
      const f = (d / k) * 0.1;
      dx[a] -= x * f; dy[a] -= y * f; dz[a] -= z * f;
      dx[b] += x * f; dy[b] += y * f; dz[b] += z * f;
    }
    const temp = 0.18 * (1 - it / iterations) + 0.004;
    for (let i = 0; i < n; i++) {
      dx[i] -= pos[i][0] * 0.5; dy[i] -= pos[i][1] * 0.5; dz[i] -= pos[i][2] * 0.5;
      const len = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i] + dz[i] * dz[i]) + 1e-9;
      const step = Math.min(len, temp);
      pos[i][0] += (dx[i] / len) * step; pos[i][1] += (dy[i] / len) * step; pos[i][2] += (dz[i] / len) * step;
    }
  }
  let cx = 0, cy = 0, cz = 0;
  for (const p of pos) { cx += p[0]; cy += p[1]; cz += p[2]; }
  cx /= n; cy /= n; cz /= n;
  // Scale so most nodes sit inside the unit sphere; the few far-flung ones (notes with no links) are pulled in to 1.3.
  const radii = pos.map((p) => { p[0] -= cx; p[1] -= cy; p[2] -= cz; return Math.hypot(p[0], p[1], p[2]); }).sort((a, b) => a - b);
  const r = Math.max(1e-9, radii[Math.min(radii.length - 1, Math.floor(radii.length * 0.65))]);
  for (const p of pos) {
    const len = Math.hypot(p[0], p[1], p[2]) / r;
    if (len > 1.3) { const k2 = 1.3 / len; p[0] *= k2; p[1] *= k2; p[2] *= k2; }
  }
  return pos.map((p) => [Math.round((p[0] / r) * 1e4) / 1e4, Math.round((p[1] / r) * 1e4) / 1e4, Math.round((p[2] / r) * 1e4) / 1e4] as Vec3);
}

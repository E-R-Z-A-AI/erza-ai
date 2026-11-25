import { Octree } from './octree.ts';

export interface LayoutForces { steps: number; theta: number; repulsion: number; distance: number; anchor: number; group: number; decay: number }
// anchor: where each node starts and is gently held (x, y from its part in the treemap, z from its group); group: index of the
// group pulling it together, or -1; mass: how hard it pushes; radius: how close another may come.
export interface LayoutInput { anchor: Float64Array; group: Int32Array; groups: number; mass: Float64Array; radius: Float64Array; links: { a: number; b: number; s: number }[] }

const MIN_ALPHA = 0.002;
const MIN_D2 = 1;
// Overlap only matters once the space has taken shape, so collision runs in the last part of the schedule.
const COLLIDE_SHARE = 0.35;

export function hash01(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

// A force layout with a fixed schedule and no randomness: Barnes–Hut repulsion, springs along links, a pull toward each
// group's centre and a gentle hold on each node's anchor, cooling at a fixed rate. The hold is what keeps the space put:
// one more file moves its anchors a little, so the others move a little too, never into a different arrangement.
export async function layout(input: LayoutInput, f: LayoutForces, pause: () => Promise<void>): Promise<Float64Array> {
  const n = input.mass.length;
  const pos = Float64Array.from(input.anchor);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const z = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const vz = new Float64Array(n);
  for (let i = 0; i < n; i++) { x[i] = pos[i * 3]; y[i] = pos[i * 3 + 1]; z[i] = pos[i * 3 + 2]; }
  const degree = new Float64Array(n);
  for (const l of input.links) { degree[l.a]++; degree[l.b]++; }
  const tree = new Octree();
  const force = { x: 0, y: 0, z: 0 };
  const gx = new Float64Array(input.groups);
  const gy = new Float64Array(input.groups);
  const gz = new Float64Array(input.groups);
  const gn = new Float64Array(input.groups);
  const maxRadius = input.radius.reduce((m, r) => Math.max(m, r), 0);
  let alpha = 1;
  const cool = 1 - Math.pow(MIN_ALPHA, 1 / Math.max(f.steps, 1));
  for (let step = 0; step < f.steps; step++) {
    tree.build(x, y, z, input.mass, n);
    for (let i = 0; i < n; i++) {
      force.x = 0; force.y = 0; force.z = 0;
      tree.apply(i, x, y, z, input.mass, -f.repulsion * alpha, f.theta * f.theta, MIN_D2, force);
      vx[i] += force.x; vy[i] += force.y; vz[i] += force.z;
    }
    for (const l of input.links) {
      const dx = x[l.b] + vx[l.b] - x[l.a] - vx[l.a];
      const dy = y[l.b] + vy[l.b] - y[l.a] - vy[l.a];
      const dz = z[l.b] + vz[l.b] - z[l.a] - vz[l.a];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const k = (((d - f.distance) / d) * alpha * l.s) / Math.min(degree[l.a], degree[l.b]);
      const bias = degree[l.a] / (degree[l.a] + degree[l.b]);
      vx[l.b] -= dx * k * bias; vy[l.b] -= dy * k * bias; vz[l.b] -= dz * k * bias;
      vx[l.a] += dx * k * (1 - bias); vy[l.a] += dy * k * (1 - bias); vz[l.a] += dz * k * (1 - bias);
    }
    gx.fill(0); gy.fill(0); gz.fill(0); gn.fill(0);
    for (let i = 0; i < n; i++) { const c = input.group[i]; if (c >= 0) { gx[c] += x[i]; gy[c] += y[i]; gz[c] += z[i]; gn[c]++; } }
    for (let i = 0; i < n; i++) {
      const c = input.group[i];
      if (c >= 0) { const k = f.group * alpha; vx[i] += (gx[c] / gn[c] - x[i]) * k; vy[i] += (gy[c] / gn[c] - y[i]) * k; vz[i] += (gz[c] / gn[c] - z[i]) * k; }
      vx[i] += (input.anchor[i * 3] - x[i]) * f.anchor; vy[i] += (input.anchor[i * 3 + 1] - y[i]) * f.anchor; vz[i] += (input.anchor[i * 3 + 2] - z[i]) * f.anchor;
    }
    if (step >= f.steps * (1 - COLLIDE_SHARE)) collide(x, y, z, vx, vy, vz, input.radius, maxRadius, n);
    for (let i = 0; i < n; i++) {
      vx[i] *= 1 - f.decay; vy[i] *= 1 - f.decay; vz[i] *= 1 - f.decay;
      x[i] += vx[i]; y[i] += vy[i]; z[i] += vz[i];
    }
    alpha *= 1 - cool;
    await pause();
  }
  for (let i = 0; i < n; i++) { pos[i * 3] = x[i]; pos[i * 3 + 1] = y[i]; pos[i * 3 + 2] = z[i]; }
  return pos;
}

// Overlapping nodes are pushed apart through a uniform grid, so only near pairs are compared.
function collide(x: Float64Array, y: Float64Array, z: Float64Array, vx: Float64Array, vy: Float64Array, vz: Float64Array, r: Float64Array, maxR: number, n: number) {
  if (maxR <= 0) return;
  const cell = maxR * 2;
  const grid = new Map<number, number[]>();
  const span = (v: number) => Math.min(Math.max(v + 1024, 0), 2047);
  const key = (a: number, b: number, c: number) => (span(a) * 2048 + span(b)) * 2048 + span(c);
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor((x[i] + vx[i]) / cell), Math.floor((y[i] + vy[i]) / cell), Math.floor((z[i] + vz[i]) / cell));
    const list = grid.get(k);
    if (list) list.push(i); else grid.set(k, [i]);
  }
  for (let i = 0; i < n; i++) {
    const px = x[i] + vx[i];
    const py = y[i] + vy[i];
    const pz = z[i] + vz[i];
    const cx = Math.floor(px / cell);
    const cy = Math.floor(py / cell);
    const cz = Math.floor(pz / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      for (const j of grid.get(key(cx + a, cy + b, cz + c)) ?? []) {
        if (j <= i) continue;
        const dx = px - x[j] - vx[j];
        const dy = py - y[j] - vy[j];
        const dz = pz - z[j] - vz[j];
        const d2 = dx * dx + dy * dy + dz * dz;
        const min = r[i] + r[j];
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 1e-3;
        const push = ((min - d) / d) * 0.5;
        const share = (r[j] * r[j]) / (r[i] * r[i] + r[j] * r[j]);
        vx[i] += dx * push * share; vy[i] += dy * push * share; vz[i] += dz * push * share;
        vx[j] -= dx * push * (1 - share); vy[j] -= dy * push * (1 - share); vz[j] -= dz * push * (1 - share);
      }
    }
  }
}

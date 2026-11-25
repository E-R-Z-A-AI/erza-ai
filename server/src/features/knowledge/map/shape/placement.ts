import { hash01, layout, type LayoutForces } from './layout.ts';
import { type KindWeights, pairWeights, type ShapeModel } from './model.ts';
import { partRects } from './treemap.ts';

export interface PlaceTuning { forces: LayoutForces; weights: KindWeights }
export interface Sphere { x: number; y: number; z: number; radius: number }

// The treemap's proportions, its width in link lengths per square root of files, and how deep the groups spread behind it.
const ASPECT = 0.62;
const WIDTH_PER_ROOT = 1.6;
const DEPTH_SHARE = 0.45;
const SPHERE_PER_ROOT = 0.6;
const RELAX_ROUNDS = 60;

export const radiusOf = (usedBy: number) => 2 + Math.sqrt(usedBy);
const widthOf = (model: ShapeModel, forces: LayoutForces) => forces.distance * WIDTH_PER_ROOT * Math.sqrt(Math.max(model.files.length, 1));

// Each file's anchor: x and y at a stable spot inside its part's cell of the treemap the Parts view draws, z from its group.
export function anchors(model: ShapeModel, forces: LayoutForces): Float64Array {
  const w = widthOf(model, forces);
  const h = w * ASPECT;
  const rects = partRects(model.parts, { x: -w / 2, y: -h / 2, w, h });
  const out = new Float64Array(model.files.length * 3);
  model.files.forEach((f, i) => {
    const r = rects.get(model.part[i]) ?? { x: -w / 2, y: -h / 2, w, h };
    const g = model.groups[model.group[i]];
    out[i * 3] = r.x + r.w * (0.1 + 0.8 * hash01(`${f.path}#x`));
    out[i * 3 + 1] = -(r.y + r.h * (0.1 + 0.8 * hash01(`${f.path}#y`)));
    out[i * 3 + 2] = (hash01(g.loose ? f.path : g.id) - 0.5) * w * DEPTH_SHARE;
  });
  return out;
}

// Places the given files: the force layout over the links between them, from and held near their anchors.
export async function place(model: ShapeModel, members: number[], tuning: PlaceTuning, pause: () => Promise<void>): Promise<Float32Array> {
  const all = anchors(model, tuning.forces);
  const local = new Map(members.map((m, k) => [m, k]));
  const anchor = new Float64Array(members.length * 3);
  members.forEach((m, k) => { anchor[k * 3] = all[m * 3]; anchor[k * 3 + 1] = all[m * 3 + 1]; anchor[k * 3 + 2] = all[m * 3 + 2]; });
  const looseIndex = model.groups.findIndex((g) => g.loose);
  const links = pairWeights(model.files.length, model.edges, tuning.weights, (i) => local.has(i)).map((p) => ({ a: local.get(p.a)!, b: local.get(p.b)!, s: Math.min(p.w, 1.5) }));
  const placed = await layout({
    anchor, links, groups: model.groups.length,
    group: Int32Array.from(members, (m) => (model.group[m] === looseIndex ? -1 : model.group[m])),
    mass: Float64Array.from(members, (m) => 1 + Math.sqrt(model.usedBy[m])),
    radius: Float64Array.from(members, (m) => radiusOf(model.usedBy[m])),
  }, tuning.forces, pause);
  return Float32Array.from(placed);
}

// One sphere per group at the middle of its files (placed, or their anchors), sized by how many it holds, nudged apart where they overlap.
export function spheres(model: ShapeModel, forces: LayoutForces, placed: Map<number, [number, number, number]>): Sphere[] {
  const all = anchors(model, forces);
  const out = model.groups.map((g) => {
    let x = 0; let y = 0; let z = 0;
    for (const m of g.members) { const p = placed.get(m); x += p ? p[0] : all[m * 3]; y += p ? p[1] : all[m * 3 + 1]; z += p ? p[2] : all[m * 3 + 2]; }
    const k = g.members.length || 1;
    return { x: x / k, y: y / k, z: z / k, radius: forces.distance * SPHERE_PER_ROOT * Math.sqrt(k) };
  });
  for (let round = 0; round < RELAX_ROUNDS; round++) {
    for (let a = 0; a < out.length; a++) for (let b = a + 1; b < out.length; b++) {
      const p = out[a]; const q = out[b];
      const dx = q.x - p.x; const dy = q.y - p.y; const dz = q.z - p.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-3;
      const min = (p.radius + q.radius) * 1.1;
      if (d >= min) continue;
      const push = (min - d) / d / 2;
      p.x -= dx * push; p.y -= dy * push; p.z -= dz * push;
      q.x += dx * push; q.y += dy * push; q.z += dz * push;
    }
  }
  return out;
}

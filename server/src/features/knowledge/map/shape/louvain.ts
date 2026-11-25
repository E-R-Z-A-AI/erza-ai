export interface WeightedEdge { a: number; b: number; w: number }
export interface LouvainOptions { resolution: number; pause?: () => Promise<void>; every?: number; maxSweeps?: number; maxLevels?: number }

// Symmetric adjacency in compressed rows; a self-loop holds the weight inside an aggregated community, counted both ways.
interface Adjacency { n: number; start: Int32Array; to: Int32Array; w: Float64Array; k: Float64Array; m2: number }

function adjacency(n: number, edges: WeightedEdge[]): Adjacency {
  const count = new Int32Array(n + 1);
  for (const e of edges) { count[e.a + 1]++; if (e.a !== e.b) count[e.b + 1]++; }
  for (let i = 0; i < n; i++) count[i + 1] += count[i];
  const start = count.slice();
  const fill = count.slice(0, n);
  const to = new Int32Array(start[n]);
  const w = new Float64Array(start[n]);
  const k = new Float64Array(n);
  for (const e of edges) {
    to[fill[e.a]] = e.b; w[fill[e.a]++] = e.w;
    if (e.a !== e.b) { to[fill[e.b]] = e.a; w[fill[e.b]++] = e.w; }
  }
  let m2 = 0;
  for (let i = 0; i < n; i++) for (let j = start[i]; j < start[i + 1]; j++) { k[i] += w[j]; m2 += w[j]; }
  return { n, start, to, w, k, m2 };
}

// One level of local moves in fixed node order; a tie keeps the current community, else takes the lowest index.
async function moveNodes(g: Adjacency, resolution: number, opts: LouvainOptions): Promise<{ community: Int32Array; moved: boolean }> {
  const community = new Int32Array(g.n);
  const tot = new Float64Array(g.n);
  for (let i = 0; i < g.n; i++) { community[i] = i; tot[i] = g.k[i]; }
  const toCommunity = new Float64Array(g.n);
  const touched = new Int32Array(g.n);
  let moved = false;
  const sweeps = opts.maxSweeps ?? 32;
  const every = opts.every ?? 2_000;
  let visits = 0;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    let changes = 0;
    for (let i = 0; i < g.n; i++) {
      const own = community[i];
      let seen = 0;
      for (let j = g.start[i]; j < g.start[i + 1]; j++) {
        const c = community[g.to[j]];
        if (g.to[j] === i) continue;
        if (toCommunity[c] === 0) touched[seen++] = c;
        toCommunity[c] += g.w[j];
      }
      tot[own] -= g.k[i];
      const scale = (resolution * g.k[i]) / (g.m2 || 1);
      let best = own;
      let bestGain = toCommunity[own] - tot[own] * scale;
      for (let s = 0; s < seen; s++) {
        const c = touched[s];
        const gain = toCommunity[c] - tot[c] * scale;
        if (gain > bestGain + 1e-12 || (Math.abs(gain - bestGain) <= 1e-12 && best !== own && c < best)) { best = c; bestGain = gain; }
      }
      for (let s = 0; s < seen; s++) toCommunity[touched[s]] = 0;
      toCommunity[own] = 0;
      tot[best] += g.k[i];
      if (best !== own) { community[i] = best; changes++; moved = true; }
      if (opts.pause && ++visits % every === 0) await opts.pause();
    }
    if (!changes) break;
  }
  return { community, moved };
}

function renumber(community: Int32Array): { ids: Int32Array; count: number } {
  const map = new Map<number, number>();
  const ids = new Int32Array(community.length);
  community.forEach((c, i) => { if (!map.has(c)) map.set(c, map.size); ids[i] = map.get(c)!; });
  return { ids, count: map.size };
}

function aggregate(g: Adjacency, ids: Int32Array, count: number): WeightedEdge[] {
  const sums = new Map<number, number>();
  for (let i = 0; i < g.n; i++) {
    for (let j = g.start[i]; j < g.start[i + 1]; j++) {
      const a = ids[i];
      const b = ids[g.to[j]];
      if (a > b) continue;
      // Inside one community both directions add up, as the self-loop's convention wants; across, only the a < b end counts.
      sums.set(a * count + b, (sums.get(a * count + b) ?? 0) + g.w[j]);
    }
  }
  return [...sums].sort((x, y) => x[0] - y[0]).map(([key, w]) => ({ a: Math.floor(key / count), b: key % count, w }));
}

// Louvain over a weighted undirected graph: no randomness, so the same graph always gives the same communities.
// Returns each node's community, numbered by the first node (in input order) that belongs to it.
export async function louvain(n: number, edges: WeightedEdge[], opts: LouvainOptions): Promise<Int32Array> {
  let membership = new Int32Array(n);
  for (let i = 0; i < n; i++) membership[i] = i;
  let level = edges;
  let size = n;
  for (let depth = 0; depth < (opts.maxLevels ?? 12); depth++) {
    const g = adjacency(size, level);
    const { community, moved } = await moveNodes(g, opts.resolution, opts);
    if (!moved) break;
    const { ids, count } = renumber(community);
    membership = membership.map((c) => ids[c]);
    level = aggregate(g, ids, count);
    size = count;
  }
  return renumber(membership).ids;
}

// Newman's modularity at a resolution, for tests and the notes: how much more weight falls inside communities than chance.
export function modularity(n: number, edges: WeightedEdge[], community: Int32Array, resolution = 1): number {
  const g = adjacency(n, edges);
  const inside = new Map<number, number>();
  const tot = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    tot.set(community[i], (tot.get(community[i]) ?? 0) + g.k[i]);
    for (let j = g.start[i]; j < g.start[i + 1]; j++) if (community[g.to[j]] === community[i]) inside.set(community[i], (inside.get(community[i]) ?? 0) + g.w[j]);
  }
  let q = 0;
  for (const [c, t] of tot) q += (inside.get(c) ?? 0) / g.m2 - resolution * (t / g.m2) ** 2;
  return q;
}

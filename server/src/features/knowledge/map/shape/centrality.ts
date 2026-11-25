// How many distinct files use or mention each file.
export function usedBy(n: number, links: { a: number; b: number; directed: boolean }[]): Int32Array {
  const seen = new Set<number>();
  const out = new Int32Array(n);
  for (const l of links) if (l.directed && !seen.has(l.a * n + l.b)) { seen.add(l.a * n + l.b); out[l.b]++; }
  return out;
}

// Betweenness by Brandes' method from evenly spaced sources in file order (all of them when there are few enough), so it is
// exact on small projects, a fixed sample on large ones, and the same every time. Cost: sources x (files + links).
export async function betweenness(near: Int32Array[], sources: number, pause: () => Promise<void>): Promise<Float64Array> {
  const n = near.length;
  const score = new Float64Array(n);
  if (n < 3) return score;
  const step = Math.max(1, Math.floor(n / sources));
  const order = new Int32Array(n);
  const sigma = new Float64Array(n);
  const dist = new Int32Array(n);
  const delta = new Float64Array(n);
  let used = 0;
  for (let s = 0; s < n; s += step) {
    sigma.fill(0); dist.fill(-1); delta.fill(0);
    sigma[s] = 1; dist[s] = 0;
    let head = 0;
    let tail = 0;
    order[tail++] = s;
    while (head < tail) {
      const v = order[head++];
      for (const w of near[v]) {
        if (dist[w] < 0) { dist[w] = dist[v] + 1; order[tail++] = w; }
        if (dist[w] === dist[v] + 1) sigma[w] += sigma[v];
      }
    }
    for (let k = tail - 1; k > 0; k--) {
      const w = order[k];
      for (const v of near[w]) if (dist[v] === dist[w] - 1) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
      score[w] += delta[w];
    }
    if (++used % 32 === 0) await pause();
  }
  const scale = n / used;
  for (let i = 0; i < n; i++) score[i] *= scale / 2;
  return score;
}

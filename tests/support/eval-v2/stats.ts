export interface Interval { p: number; low: number; high: number; n: number }

const Z = 1.959964;

export function wilson(successes: number, n: number): Interval {
  if (n === 0) return { p: NaN, low: NaN, high: NaN, n };
  const p = successes / n;
  const d = 1 + (Z * Z) / n;
  const centre = (p + (Z * Z) / (2 * n)) / d;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / d;
  return { p, low: successes === 0 ? 0 : Math.max(0, centre - half), high: successes === n ? 1 : Math.min(1, centre + half), n };
}

// Two-sided exact binomial on the discordant pairs: b = only A right, c = only B right.
export function mcnemarExact(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  let term = Math.exp(-n * Math.LN2);
  for (let i = 0; i <= k; i++) {
    tail += term;
    term = (term * (n - i)) / (i + 1);
  }
  return Math.min(1, 2 * tail);
}

export function pairedCounts(a: boolean[], b: boolean[]): { onlyA: number; onlyB: number } {
  if (a.length !== b.length) throw new Error('paired arms need the same questions');
  let onlyA = 0;
  let onlyB = 0;
  a.forEach((x, i) => { if (x && !b[i]) onlyA++; else if (!x && b[i]) onlyB++; });
  return { onlyA, onlyB };
}

export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Resamples whole documents, so several questions on one document do not make the interval too narrow.
export function clusterBootstrap(items: { cluster: string; value: number }[], draws: number, seed: number): Interval {
  const n = items.length;
  if (n === 0) return { p: NaN, low: NaN, high: NaN, n };
  const groups = new Map<string, number[]>();
  for (const it of items) groups.set(it.cluster, [...(groups.get(it.cluster) ?? []), it.value]);
  const list = [...groups.values()];
  const rand = seededRandom(seed);
  const means: number[] = [];
  for (let d = 0; d < draws; d++) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const g = list[Math.floor(rand() * list.length)];
      for (const v of g) sum += v;
      count += g.length;
    }
    means.push(sum / count);
  }
  means.sort((x, y) => x - y);
  const at = (q: number) => means[Math.min(draws - 1, Math.floor(q * draws))];
  return { p: items.reduce((s, it) => s + it.value, 0) / n, low: at(0.025), high: at(0.975), n };
}

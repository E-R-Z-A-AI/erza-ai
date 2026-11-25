import type { Case } from './context-bench-truth.ts';

export interface Reading { chars: number; found: boolean }
export interface Run { files: string[]; ms: number; chars: number; fast?: boolean; reading?: Reading }
export type Arm = Map<string, Run>;
export interface Score {
  n: number; r3: number; r5: number; r10: number; r20: number; mrr: number; p50: number; p95: number; chars: number; fastShare?: number;
  // hit@k: the share of cases with at least one right file in the first k, beside recall, which a commit of many files caps.
  h1: number; h3: number; h10: number;
  firstP50?: number; firstP90?: number; missed?: number;
}

export const quantile = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] ?? 0;
export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// What an agent reading the list top-down reads until it holds a right file: the sizes of the files up to and
// including the first right one. With no right file in the list it read all of it, so the sum is a lower bound.
export function charsToFirstRight(files: string[], relevant: string[], sizeOf: (file: string) => number): Reading {
  let chars = 0;
  for (const f of files) {
    chars += sizeOf(f);
    if (relevant.includes(f)) return { chars, found: true };
  }
  return { chars, found: false };
}

export function score(cases: Case[], arm: Arm, sizeOf?: (file: string) => number): Score {
  const recall = (c: Case, k: number) => c.relevant.filter((f) => arm.get(c.id)!.files.slice(0, k).includes(f)).length / c.relevant.length;
  const hit = (k: number) => mean(cases.map((c) => Number(arm.get(c.id)!.files.slice(0, k).some((f) => c.relevant.includes(f)))));
  const rr = (c: Case) => { const i = arm.get(c.id)!.files.findIndex((f) => c.relevant.includes(f)); return i === -1 ? 0 : 1 / (i + 1); };
  const runs = cases.map((c) => arm.get(c.id)!);
  const fast = runs.filter((r) => r.fast !== undefined);
  const readings = cases.flatMap((c) => { const r = arm.get(c.id)!; const x = r.reading ?? (sizeOf ? charsToFirstRight(r.files, c.relevant, sizeOf) : null); return x ? [x] : []; });
  return {
    n: cases.length, r3: mean(cases.map((c) => recall(c, 3))), r5: mean(cases.map((c) => recall(c, 5))), r10: mean(cases.map((c) => recall(c, 10))), r20: mean(cases.map((c) => recall(c, 20))), mrr: mean(cases.map(rr)), h1: hit(1), h3: hit(3), h10: hit(10),
    p50: quantile(runs.map((r) => r.ms), 0.5), p95: quantile(runs.map((r) => r.ms), 0.95), chars: mean(runs.map((r) => r.chars)),
    ...(fast.length ? { fastShare: fast.filter((r) => r.fast).length / fast.length } : {}),
    ...(readings.length ? { firstP50: quantile(readings.map((x) => x.chars), 0.5), firstP90: quantile(readings.map((x) => x.chars), 0.9), missed: readings.filter((x) => !x.found).length / readings.length } : {}),
  };
}

export const fmt = (s: Score) => `n=${s.n} R@3 ${s.r3.toFixed(3)} R@5 ${s.r5.toFixed(3)} R@10 ${s.r10.toFixed(3)} R@20 ${s.r20.toFixed(3)} MRR ${s.mrr.toFixed(3)} hit@1 ${s.h1.toFixed(3)} hit@3 ${s.h3.toFixed(3)} hit@10 ${s.h10.toFixed(3)} p50 ${s.p50.toFixed(0)}ms p95 ${s.p95.toFixed(0)}ms chars ${s.chars.toFixed(0)}${s.fastShare !== undefined ? ` fast ${(s.fastShare * 100).toFixed(0)}%` : ''}${s.firstP50 !== undefined ? ` toFirst p50 ${s.firstP50.toFixed(0)} p90 ${s.firstP90!.toFixed(0)} missed ${(s.missed! * 100).toFixed(0)}%` : ''}`;

export const recallAt = (c: Case, arm: Arm, k: number) => c.relevant.filter((f) => arm.get(c.id)!.files.slice(0, k).includes(f)).length / c.relevant.length;

// The 95% interval of the mean difference between two arms on the same cases: cases are drawn again with replacement,
// from a fixed seed so a run prints the same interval twice. An interval that holds 0 is no measured difference.
export function pairedInterval(cases: Case[], a: Arm, b: Arm, measure: (c: Case, arm: Arm) => number, draws = 2000): { diff: number; low: number; high: number } {
  const d = cases.map((c) => measure(c, b) - measure(c, a));
  if (!d.length) return { diff: 0, low: 0, high: 0 };
  let seed = 0x2545f491;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const means = Array.from({ length: draws }, () => { let sum = 0; for (let i = 0; i < d.length; i++) sum += d[Math.floor(next() * d.length)]; return sum / d.length; }).sort((x, y) => x - y);
  return { diff: mean(d), low: means[Math.floor(draws * 0.025)], high: means[Math.floor(draws * 0.975)] };
}

import { VERDICTS, assertOneCommitPerCell, type SampleRecord } from './records.ts';
import { LAYERS } from './schema.ts';
import { clusterBootstrap, mcnemarExact, pairedCounts, wilson, type Interval } from './stats.ts';
import { reciprocalRank } from './metrics.ts';

const pct = (i: Interval) => (Number.isNaN(i.p) ? 'n/a' : `${(100 * i.p).toFixed(0)}% [${(100 * i.low).toFixed(0)}-${(100 * i.high).toFixed(0)}]`);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export interface ReportOptions { draws: number; seed: number }

export function table(rows: SampleRecord[], opts: ReportOptions): string {
  assertOneCommitPerCell(rows);
  const out = [`${'arm'.padEnd(46)} ${'layer'.padEnd(20)} split  n    recall@k (Wilson)   complete@k (Wilson)   MRR (by document)   overlap`];
  const arms = [...new Set(rows.map((r) => r.arm))];
  for (const arm of arms) {
    for (const layer of LAYERS) {
      if (layer === 'unanswerable') continue;
      for (const split of ['dev', 'test'] as const) {
        const cell = rows.filter((r) => r.arm === arm && r.layer === layer && r.split === split);
        if (!cell.length) continue;
        const any = wilson(cell.filter((r) => r.any).length, cell.length);
        const complete = wilson(cell.filter((r) => r.complete).length, cell.length);
        const mrr = clusterBootstrap(cell.map((r) => ({ cluster: r.cluster, value: reciprocalRank(r.firstRank, r.k) })), opts.draws, opts.seed);
        const overlap = mean(cell.flatMap((r) => (r.overlap === null ? [] : [r.overlap])));
        out.push(`${arm.padEnd(46)} ${layer.padEnd(20)} ${split.padEnd(5)} ${String(cell.length).padStart(3)}  ${pct(any).padEnd(19)} ${pct(complete).padEnd(21)} ${mrr.p.toFixed(2)} [${mrr.low.toFixed(2)}-${mrr.high.toFixed(2)}]   ${Number.isNaN(overlap) ? 'n/a' : overlap.toFixed(2)}`);
      }
    }
  }
  return out.join('\n');
}

export function verdicts(rows: SampleRecord[]): string {
  const graded = rows.filter((r) => r.verdict);
  if (!graded.length) return 'no graded answers';
  const out: string[] = [];
  for (const arm of [...new Set(graded.map((r) => r.arm))]) {
    for (const layer of LAYERS) {
      const cell = graded.filter((r) => r.arm === arm && r.layer === layer);
      if (!cell.length) continue;
      const n = (v: string) => cell.filter((r) => r.verdict === v).length;
      const scored = n('correct') + n('partial') + n('wrong');
      out.push(`${arm} | ${layer}: correct ${pct(wilson(n('correct'), scored))} of ${scored} scored; ${VERDICTS.filter((v) => v === 'partial' || v === 'wrong').map((v) => `${v} ${n(v)}`).join(', ')}; indeterminate ${n('indeterminate')}, judge-error ${n('judge-error')} (not counted as wrong)`);
    }
  }
  return out.join('\n');
}

// Pairs two arms (or two runs) by question id on complete-evidence recall; both must hold the same questions.
export function compare(a: SampleRecord[], b: SampleRecord[]): string {
  const byId = new Map(b.map((r) => [r.id, r]));
  const ids = a.filter((r) => byId.has(r.id));
  if (!ids.length || ids.length !== a.length || ids.length !== b.length) throw new Error('compared runs must hold the same questions');
  const { onlyA, onlyB } = pairedCounts(ids.map((r) => r.complete), ids.map((r) => byId.get(r.id)!.complete));
  return `paired on ${ids.length} questions: only first right ${onlyA}, only second right ${onlyB}, McNemar exact p = ${mcnemarExact(onlyA, onlyB).toFixed(4)}`;
}

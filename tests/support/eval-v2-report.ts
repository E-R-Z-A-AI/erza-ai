// node tests/support/eval-v2-report.ts <records.jsonl> [more.jsonl ...] [--compare "armA,armB"] [--draws 2000] [--seed 1]
// One table per layer and split with Wilson intervals (recall) and document-resampled intervals (MRR).
// Several files are merged; a cell that mixes commits is refused. --compare pairs two arms on complete-evidence recall.
// With two files and no --compare, the two runs are paired instead. Prints only aggregates.
import { parseArgs } from 'node:util';
import { readRecords } from './eval-v2/records.ts';
import { compare, table, verdicts } from './eval-v2/report.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { compare: { type: 'string' }, draws: { type: 'string', default: '2000' }, seed: { type: 'string', default: '1' } } });
if (!positionals.length) { console.error('give at least one records file'); process.exit(1); }
const runs = positionals.map(readRecords);
const rows = runs.flat();
for (const run of runs) console.log(`${table(run, { draws: Number(values.draws), seed: Number(values.seed) })}\n`);
console.log(verdicts(rows));
if (values.compare) {
  const [x, y] = values.compare.split(',');
  console.log(`\n${x} vs ${y}: ${compare(rows.filter((r) => r.arm === x), rows.filter((r) => r.arm === y))}`);
} else if (runs.length === 2) {
  console.log(`\nrun 1 vs run 2: ${compare(runs[0], runs[1])}`);
}

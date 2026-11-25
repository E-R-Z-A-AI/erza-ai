// node tests/support/eval-v2-bench.ts [--set <questions-v2.jsonl>] [--corpus <folder>] [--k 10] [--arms a,b] [--split dev|test] [--out <records.jsonl>]
// Runs the retrieval arms of documents-bench over a v2 file and writes one JSONL record per sample and arm.
// Refuses a file that fails validation (including a changed split). Unanswerable questions are not scored here.
// Answer grading is separate: add `verdict` to records after grading; eval-v2-report.ts reports it.
// Questions and corpus stay in ERZA's data folder. Not part of vitest.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import '../../server/src/load-env.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { createArms } from './documents-arms.ts';
import { retrieval, tokenOverlap } from './eval-v2/metrics.ts';
import { writeRecords, type SampleRecord } from './eval-v2/records.ts';
import { parseJsonl } from './eval-v2/schema.ts';
import { validate } from './eval-v2/validate.ts';

const { values } = parseArgs({ options: { set: { type: 'string' }, corpus: { type: 'string' }, k: { type: 'string', default: '10' }, arms: { type: 'string' }, split: { type: 'string' }, out: { type: 'string' } } });
const live = loadConfig(process.env);
const setFile = values.set ?? path.join(live.dataDir, 'evaluations', 'questions-v2.jsonl');
const corpus = values.corpus ?? path.join(live.dataDir, 'evaluations', 'documents-corpus');
const out = values.out ?? path.join(live.dataDir, 'evaluations', `records-v2-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
const K = Number(values.k);

const parsed = parseJsonl(fs.readFileSync(setFile, 'utf8'));
const checked = validate(parsed.rows, corpus);
const errors = [...parsed.errors, ...checked.errors];
if (errors.length) {
  for (const e of errors) console.error(`error: ${e}`);
  console.error('refusing to run: fix the question file first (eval-v2-validate.ts)');
  process.exit(1);
}
const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
if (dirty) console.error('warning: working tree has uncommitted changes; the commit in the records will not describe this run exactly');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

const questions = checked.questions.filter((q) => q.layer !== 'unanswerable' && (!values.split || q.split === values.split));
const project = { id: 'documents-bench', name: 'documents bench', path: corpus, kind: 'general' as const };
const { arms, docIndex, docModels } = createArms(live, project, K, values.arms);
await docIndex.index(project);

const rows: SampleRecord[] = [];
for (const arm of arms) {
  await arm.prepare();
  for (const q of questions) {
    const started = performance.now();
    const found = await arm.ask(q.q);
    const ms = performance.now() - started;
    const r = retrieval(q.evidence, found, K);
    const passages = q.evidence.flatMap((e) => (e.passage ? [e.passage] : []));
    rows.push({
      commit, arm: arm.name, id: q.id, layer: q.layer, split: q.split, k: K, ...r, cluster: q.evidence[0].file, ms,
      overlap: passages.length ? tokenOverlap(q.q, passages.join(' ')) : null,
      models: [docModels.chat()?.id].flatMap((m) => (m ? [m] : [])),
    });
  }
  console.log(`${arm.name}: ${questions.length} questions`);
}
writeRecords(out, rows);
console.log(`records: ${rows.length} rows at commit ${commit.slice(0, 8)} -> ${out}`);

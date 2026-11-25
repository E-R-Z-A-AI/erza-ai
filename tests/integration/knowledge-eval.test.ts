import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runKnowledgeEval } from '../support/knowledge-eval.ts';

// The tuning set lives beside the repository; without it this measurement is skipped, not failed.
const TUNING = path.resolve(process.env.ACC_EVAL_TUNING ?? path.join(import.meta.dirname, '../../../acc-eval/tuning'));
const REPORT = path.join(import.meta.dirname, '..', '..', '.acc-test', 'knowledge-eval.txt');

describe.skipIf(!fs.existsSync(path.join(TUNING, 'scenarios.json')))('knowledge search: tuning set', () => {
  it('scores recall@5 and MRR per category and never leaks an excluded file or secret', async () => {
    const report = await runKnowledgeEval(TUNING);
    fs.mkdirSync(path.dirname(REPORT), { recursive: true });
    fs.writeFileSync(REPORT, `${report.lines.join('\n')}\n`);
    console.log(report.lines.join('\n'));
    expect(report.leaks).toEqual([]);
  });
});

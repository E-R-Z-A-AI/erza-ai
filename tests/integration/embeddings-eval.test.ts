import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runKnowledgeEval } from '../support/knowledge-eval.ts';
import { evaluateHybrid } from '../support/skill-eval.ts';

// Opt-in: needs a live embedding service from ACC_MODEL_EMBEDDINGS_*, so `npm test` stays offline.
const ON = process.env.ACC_EVAL_EMBEDDINGS === '1';
const TUNING = path.resolve(process.env.ACC_EVAL_TUNING ?? path.join(import.meta.dirname, '../../../acc-eval/tuning'));
const CATALOG = process.env.ACC_EVAL_SKILL_CATALOG ?? '';
const REPORTS = path.join(import.meta.dirname, '..', '..', '.acc-test');
const modelEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k, v]) => k.startsWith('ACC_MODEL_EMBEDDINGS_') && v !== undefined)) as Record<string, string>;
const write = (name: string, lines: string[]) => { fs.mkdirSync(REPORTS, { recursive: true }); fs.writeFileSync(path.join(REPORTS, `embeddings-eval-${name}.txt`), `${lines.join('\n')}\n`); console.log(lines.join('\n')); };

describe.skipIf(!ON || !fs.existsSync(path.join(TUNING, 'scenarios.json')))('embeddings eval: tuning set', () => {
  it.skipIf(!fs.existsSync(CATALOG))('hybrid skill routing keeps lexical none-accuracy and recall', async () => {
    const r = await evaluateHybrid(CATALOG, path.join(TUNING, 'scenarios.json'));
    write('skills', r.lines);
    const [lex, hyb] = [r.lexical.all, r.hybrid[0].all];
    expect(hyb.noneTrue / hyb.noneCases).toBeGreaterThanOrEqual(lex.noneTrue / lex.noneCases);
    expect(hyb.reqHit).toBeGreaterThanOrEqual(lex.reqHit);
  }, 600_000);

  it('semantic knowledge search covers every passage and never leaks', async () => {
    const report = await runKnowledgeEval(TUNING, modelEnv());
    write('knowledge', report.lines);
    expect(report.leaks).toEqual([]);
    expect(report.byCategory.crossLanguage.recall5).toBeGreaterThan(0);
  }, 600_000);
});

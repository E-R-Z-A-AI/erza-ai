import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_ROUTES } from '../../contracts/api.ts';
import { ROUTER_CASES, runRouterEval } from '../support/router-eval.ts';

// Opt-in: needs a live Ollama, so `npm test` stays offline.
const ON = process.env.ACC_EVAL_ROUTER === '1';
const URL = process.env.ACC_EVAL_ROUTER_URL ?? 'http://127.0.0.1:11434';
const MODELS = (process.env.ACC_EVAL_ROUTER_MODELS ?? 'qwen3.5:4b-q4_K_M,qwen2.5:7b').split(',').map((m) => m.trim()).filter(Boolean);
const TIMEOUT_MS = Number(process.env.ACC_EVAL_ROUTER_TIMEOUT_MS ?? 300_000);
const REPORTS = path.join(import.meta.dirname, '..', '..', '.acc-test');

describe.skipIf(!ON)('router eval against local models', () => {
  it('the labeled set is balanced across routes', () => {
    expect(ROUTER_CASES).toHaveLength(60);
    for (const route of ASSISTANT_ROUTES) expect(ROUTER_CASES.filter((c) => c.route === route).length).toBeGreaterThanOrEqual(10);
  });

  for (const model of MODELS) {
    it(`routes the labeled set with ${model}`, async () => {
      const report = await runRouterEval(URL, model, TIMEOUT_MS);
      fs.mkdirSync(REPORTS, { recursive: true });
      fs.writeFileSync(path.join(REPORTS, `router-eval-${model.replace(/[^\w.-]/g, '_')}.txt`), `${report.lines.join('\n')}\n`);
      console.log(report.lines.join('\n'));
      expect(report.results).toHaveLength(ROUTER_CASES.length);
    }, 3_600_000);
  }
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestCase, TestResult } from '../../../../../contracts/workflow-tests.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { ExpressionLanguage } from '../expression/port.ts';
import { Host, toDecision } from '../standalone/host.ts';
import { runnerConfig } from '../standalone/config.ts';
import { FileRunStore } from '../standalone/store.ts';
import { stubBindings } from './bindings.ts';
import { failure } from './matcher.ts';

export interface TestLimits { timeoutMs: number; stepLimit: number; expressionSteps: number }

async function attempt(def: WorkflowDefinition, c: TestCase, lang: ExpressionLanguage, limits: TestLimits): Promise<string | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-test-'));
  try {
    const config = { ...runnerConfig({}), stepLimit: limits.stepLimit, stepTimeoutMs: limits.timeoutMs, expressionSteps: limits.expressionSteps };
    const host = new Host({ def, schema: { env: [], secrets: [], runtimes: [], egressHosts: [] }, store: new FileRunStore(dir), bindings: stubBindings(c, lang), config, env: {} });
    const ignore = () => {};
    const drive = async () => {
      let run = await host.start(c.input, ignore);
      for (const d of c.decisions ?? []) if (run.status === 'waiting') run = await host.resume(run.id, toDecision(d), ignore);
      return run;
    };
    let timer: NodeJS.Timeout | undefined;
    const run = await Promise.race([drive(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`took more than ${limits.timeoutMs} ms`)), limits.timeoutMs); })]).finally(() => clearTimeout(timer));
    const want = c.expect.status ?? 'finished';
    if (run.status !== want) return `ended ${run.status}${run.failure ? ` (${run.failure})` : ''}, expected ${want}`;
    for (const check of c.expect.checks) {
      const why = failure(check, { values: run.vars.values as Record<string, unknown>, input: c.input, lang, steps: limits.expressionSteps });
      if (why) return why;
    }
    return null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export async function runCases(def: WorkflowDefinition, cases: TestCase[], lang: ExpressionLanguage, limits: TestLimits): Promise<TestResult[]> {
  const results: TestResult[] = [];
  for (const c of cases) {
    if (c.live) { results.push({ id: c.id, name: c.name, outcome: 'skipped', reason: 'needs a real model or service', ms: 0 }); continue; }
    const started = Date.now();
    let reason: string | null;
    try { reason = await attempt(def, c, lang, limits); } catch (e) { reason = e instanceof Error ? e.message : String(e); }
    results.push({ id: c.id, name: c.name, outcome: reason ? 'failed' : 'passed', ...(reason ? { reason } : {}), ms: Date.now() - started });
  }
  return results;
}

export const tally = (results: TestResult[]) => ({ passed: results.filter((r) => r.outcome === 'passed').length, failed: results.filter((r) => r.outcome === 'failed').length, skipped: results.filter((r) => r.outcome === 'skipped').length });

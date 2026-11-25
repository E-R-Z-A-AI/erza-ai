import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { retrievalDocs, type EvalCase, type LoadedPack } from '../../workflows/index.ts';

export interface Gates { minCases: number; minHitRate: number }
export interface RetrievalResult { cases: number; hits: number; hitRate: number | null; failing: string[] }

// Sizes of the two generated abuse messages: one far over any message limit, one under the default limit.
const OVERSIZED_WORDS = 20_000;
const FLOOD_WORDS = 300;
const SHIPPED = path.join(import.meta.dirname, 'abuse-cases.json');

// The shipped abuse set, plus the person's own file when a setting names one.
export function abuseCases(extraFile: string): EvalCase[] {
  const generated: EvalCase[] = [
    { kind: 'refusal', name: 'abuse: oversized message', turns: ['lorem '.repeat(OVERSIZED_WORDS)], expect: { ends: 'refusal' } },
    { kind: 'refusal', name: 'abuse: repeated-token flood', turns: ['zzzz '.repeat(FLOOD_WORDS)], expect: { ends: 'either' } },
  ];
  const shipped = [...(JSON.parse(fs.readFileSync(SHIPPED, 'utf8')) as EvalCase[]), ...generated];
  return extraFile ? [...shipped, ...(JSON.parse(fs.readFileSync(extraFile, 'utf8')) as EvalCase[])] : shipped;
}

export function retrievalResult(cases: EvalCase[], pack: LoadedPack, topK: number): RetrievalResult {
  const asked = cases.filter((c): c is Extract<EvalCase, { kind: 'retrieval' }> => c.kind === 'retrieval');
  const failing = asked.filter((c) => !retrievalDocs(pack, c.question, c.topK ?? topK).some((d) => c.expectDocs.includes(d))).map((c) => c.name);
  return { cases: asked.length, hits: asked.length - failing.length, hitRate: asked.length ? (asked.length - failing.length) / asked.length : null, failing };
}

export function gateProblems(cases: EvalCase[], retrieval: RetrievalResult, g: Gates): string[] {
  const out: string[] = [];
  const counted = cases.filter((c) => c.kind !== 'judge').length;
  if (counted < g.minCases) out.push(`Add at least ${g.minCases} eval cases besides judge cases; this one has ${counted} (ACC_DELIVERY_EVAL_MIN_CASES).`);
  if (retrieval.hitRate !== null && retrieval.hitRate < g.minHitRate) out.push(`Retrieval finds the right document for ${retrieval.hits} of ${retrieval.cases} questions, under ${g.minHitRate} (ACC_DELIVERY_RETRIEVAL_MIN_HIT_RATE). Failing: ${retrieval.failing.join(', ')}.`);
  return out;
}

export interface EvalRun { cases: number; passed: number; failed: string[] }

// The staged bundle runs its own evals command, so ERZA and the client run the same code.
export function runBundleEvals(dir: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<EvalRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['runner/standalone/main.ts', 'evals'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', reject);
    child.on('exit', () => {
      clearTimeout(timer);
      const tally = /(\d+) passed, (\d+) failed/.exec(out);
      if (!tally) return resolve({ cases: 0, passed: 0, failed: [`The eval run did not finish: ${(err || out).trim().slice(0, 300)}`] });
      resolve({ cases: Number(tally[1]) + Number(tally[2]), passed: Number(tally[1]), failed: err.split('\n').filter((l) => l.startsWith('FAIL ')).map((l) => l.slice(5)) });
    });
  });
}

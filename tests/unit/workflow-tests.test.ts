import { describe, expect, it } from 'vitest';
import type { TestCase } from '../../contracts/workflow-tests.ts';
import { testCasesSchema } from '../../contracts/workflow-tests.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { failure } from '../../server/src/features/workflows/tests/matcher.ts';
import { runCases } from '../../server/src/features/workflows/tests/runner.ts';

const lang = celLanguage(2_000);
const ground = (values: Record<string, unknown>) => ({ values, input: { n: 2 }, lang, steps: 10_000 });
const limits = { timeoutMs: 5_000, stepLimit: 100, expressionSteps: 10_000 };

describe('test expectations', () => {
  it('equals compares deeply and reads dotted paths', () => {
    expect(failure({ kind: 'equals', key: 'a.b', value: [1, { x: 2 }] }, ground({ a: { b: [1, { x: 2 }] } }))).toBeNull();
    expect(failure({ kind: 'equals', key: 'a', value: 1 }, ground({ a: 2 }))).toMatch(/is 2, expected 1/);
  });

  it('contains finds text in text and an element in a list', () => {
    expect(failure({ kind: 'contains', key: 't', value: 'ell' }, ground({ t: 'hello' }))).toBeNull();
    expect(failure({ kind: 'contains', key: 't', value: 'zz' }, ground({ t: 'hello' }))).toMatch(/does not contain/);
    expect(failure({ kind: 'contains', key: 'l', value: { id: 1 } }, ground({ l: [{ id: 1 }] }))).toBeNull();
    expect(failure({ kind: 'contains', key: 'l', value: 1 }, ground({ l: 'x' }))).not.toBeNull();
  });

  it('a CEL check must be exactly true, and a broken one says why', () => {
    expect(failure({ kind: 'cel', src: 'state.a == inputs.n' }, ground({ a: 2 }))).toBeNull();
    expect(failure({ kind: 'cel', src: 'state.a > 5' }, ground({ a: 2 }))).toMatch(/not true/);
    expect(failure({ kind: 'cel', src: 'state.a +' }, ground({ a: 2 }))).toMatch(/does not read/);
  });
});

const def: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { doubled: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'dbl', type: 'data.set', config: { key: 'doubled', value: { lang: 'cel', src: 'inputs.n * 2' } } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'dbl', toPort: 'in' }, { from: 'dbl', fromPort: 'next', to: 'end', toPort: 'in' }],
};
const kase = (patch: Partial<TestCase>): TestCase => ({ id: 'c1', name: 'doubles', input: { n: 4 }, expect: { checks: [{ kind: 'equals', key: 'doubled', value: 8 }] }, ...patch });

describe('running cases', () => {
  it('passes, fails with the reason, and skips a live case', async () => {
    const results = await runCases(def, [kase({}), kase({ id: 'c2', input: { n: 1 } }), kase({ id: 'c3', live: true }), kase({ id: 'c4', expect: { status: 'failed', checks: [] } })], lang, limits);
    expect(results.map((r) => r.outcome)).toEqual(['passed', 'failed', 'skipped', 'failed']);
    expect(results[1].reason).toMatch(/is 2, expected 8/);
    expect(results[3].reason).toMatch(/ended finished, expected failed/);
  });

  it('a case schema refuses duplicate ids, unknown fields and too many cases', () => {
    expect(testCasesSchema(5).safeParse([kase({}), kase({})]).success).toBe(false);
    expect(testCasesSchema(5).safeParse([{ ...kase({}), extra: 1 }]).success).toBe(false);
    expect(testCasesSchema(1).safeParse([kase({}), kase({ id: 'c2' })]).success).toBe(false);
  });
});

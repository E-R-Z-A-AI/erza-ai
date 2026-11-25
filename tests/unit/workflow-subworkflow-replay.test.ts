import { describe, expect, it } from 'vitest';
import { isIdempotent } from '../../server/src/features/workflows/engine/steps.ts';
import { step } from '../../server/src/features/workflows/nodes/flow/subworkflow/step.ts';

const call = { id: 'call', type: 'flow.subworkflow', config: { workflowId: 'child', output: 'r' } };
const started: { key?: string }[] = [];
const ctx = (visits: number) => ({
  node: call, run: { id: 'run-1', scope: { kind: 'personal', id: 'p' }, runAs: 'owner', projectId: null }, vars: { visits }, evaluate: () => null,
  bindings: { flow: { startChild: async (r: { key?: string }) => { started.push(r); return 'child-run'; } } },
}) as never;

describe('a sub-workflow call after a process stop', () => {
  it('is repeated rather than failed, and its key makes the repeat return the child it already started', async () => {
    expect(isIdempotent(step, call as never)).toBe(true);
    await step.run(ctx(4));
    await step.run(ctx(4));
    await step.run(ctx(9));
    expect(started.map((r) => r.key)).toEqual(['sub:run-1:call:4', 'sub:run-1:call:4', 'sub:run-1:call:9']);
  });
});

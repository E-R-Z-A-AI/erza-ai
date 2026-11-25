import { expect, it } from 'vitest';
import { approvalCards } from '../../server/src/features/workflows/engine/approval-card.ts';

it('an approval card carries the step kind looked up from the run version, and none when the lookup fails', async () => {
  const row = (versionId: string) => ({ id: 'i1', runId: 'r1', nodeId: 'ask', state: 'open', interrupt: { id: 'i1', question: 'Send it?', allowed: [], timeoutMs: null, timeoutDecision: null }, decision: null, dueAt: null, createdAt: '2026-01-01T00:00:00Z', workflowId: 'w1', versionId }) as never;
  const look = { workflowName: () => 'Weekly note', previous: async () => null, previewChars: 100, stepType: async (_w: string, v: string) => { if (v === 'bad') throw new Error('gone'); return 'human.approval'; } };
  const [ok] = await approvalCards([row('v1')], look);
  expect(ok).toMatchObject({ step: 'ask', stepType: 'human.approval' });
  const [missing] = await approvalCards([row('bad')], look);
  expect(missing.stepType).toBeNull();
});

import type { WorkflowDefinition } from '../../contracts/workflows.ts';

const str = { type: 'string' };

// AC-1: a persona writes, a person approves, a persona reviews, the review is kept.
export const SAMPLE: WorkflowDefinition = {
  schemaVersion: 1,
  inputs: { type: 'object', properties: { topic: str } },
  outputs: { type: 'object', properties: { review: str } },
  state: { draft: { schema: str, reducer: 'last' }, review: { schema: str, reducer: 'last' } },
  entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'write', type: 'agent.persona', config: { personaId: 'writer', prompt: 'Draft notes on the topic.', output: 'draft' }, retry: { max: 2, backoffMs: 1000, onlyIdempotent: true }, timeoutMs: 600_000 },
    { id: 'approve', type: 'human.approval', config: { message: 'Approve the draft?' } },
    { id: 'review', type: 'agent.persona', config: { personaId: 'reviewer', prompt: 'Review the draft.', output: 'review' } },
    { id: 'done', type: 'data.set', config: { sets: [{ key: 'review', value: { lang: 'cel', src: 'state.review' } }] } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: 'write', toPort: 'in' },
    { from: 'write', fromPort: 'next', to: 'approve', toPort: 'in' },
    { from: 'approve', fromPort: 'approved', to: 'review', toPort: 'in' },
    { from: 'approve', fromPort: 'rejected', to: 'end', toPort: 'in' },
    { from: 'review', fromPort: 'next', to: 'done', toPort: 'in' },
    { from: 'done', fromPort: 'next', to: 'end', toPort: 'in' },
  ],
};

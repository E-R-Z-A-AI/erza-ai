import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';

export const PROPOSE_NODE = 'propose';
export const PROPOSE_WORKFLOW = 'behaviour-proposal';
const PROMPT = 'You improve one piece of an agent\'s guidance. Inputs holds the current text and what the person corrected or marked. Change as little as possible, only to prevent what the evidence shows. Reply with JSON only: {"after": "the whole new text", "reason": "one short paragraph"}. If no change is justified, reply {"after": "", "reason": ""}.';

export const proposeDefinition = (profileId: string): WorkflowDefinition => ({
  schemaVersion: 1,
  inputs: { type: 'object', properties: { target: { type: 'string' }, current: { type: 'string' }, evidence: { type: 'string' } } },
  outputs: { type: 'object', properties: {} },
  state: { proposal: { schema: { type: 'string' }, reducer: 'last' } },
  entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: PROPOSE_NODE, type: 'model.call', config: { profileId, prompt: PROMPT, output: 'proposal' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: PROPOSE_NODE, toPort: 'in' },
    { from: PROPOSE_NODE, fromPort: 'next', to: 'end', toPort: 'in' },
  ],
});

export function parseProposal(raw: unknown): { after: string; reason: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(String(raw ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; }
  const r = parsed as { after?: unknown; reason?: unknown } | null;
  return r && typeof r.after === 'string' && typeof r.reason === 'string' ? { after: r.after, reason: r.reason } : null;
}

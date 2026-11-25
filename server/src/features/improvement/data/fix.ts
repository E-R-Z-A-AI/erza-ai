import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';

export const FIX_NODE = 'fix';
export const FIX_WORKFLOW = 'step-fix-proposal';
const PROMPT = 'You fix the settings of one workflow step that keeps failing. Inputs holds the step type, the settings it accepts, its current settings as JSON and the errors of its failed runs. Change as little as possible. Never add a host, a connection, a secret, a file path or a tool. Reply with JSON only: {"config": {the whole new settings}, "reason": "one short paragraph"}. If no change of settings would fix it, reply {"config": null, "reason": "why"}.';

export const fixDefinition = (profileId: string): WorkflowDefinition => ({
  schemaVersion: 1,
  inputs: { type: 'object', properties: { type: { type: 'string' }, accepts: { type: 'string' }, current: { type: 'string' }, errors: { type: 'string' } } },
  outputs: { type: 'object', properties: {} },
  state: { fix: { schema: { type: 'string' }, reducer: 'last' } },
  entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: FIX_NODE, type: 'model.call', config: { profileId, prompt: PROMPT, output: 'fix' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: FIX_NODE, toPort: 'in' },
    { from: FIX_NODE, fromPort: 'next', to: 'end', toPort: 'in' },
  ],
});

export function parseFix(raw: unknown): { config: Record<string, unknown> | null; reason: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(String(raw ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return null; }
  const r = parsed as { config?: unknown; reason?: unknown } | null;
  if (!r || typeof r.reason !== 'string') return null;
  if (r.config === null) return { config: null, reason: r.reason };
  return r.config && typeof r.config === 'object' && !Array.isArray(r.config) ? { config: r.config as Record<string, unknown>, reason: r.reason } : null;
}

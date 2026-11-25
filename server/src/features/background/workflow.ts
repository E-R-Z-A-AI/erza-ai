import { createHash } from 'node:crypto';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';
import { localOwner } from '../access/index.ts';
import { SYSTEM_SCOPE, type WorkflowStore } from '../workflows/index.ts';

export const SUMMARY_NODE = 'summarise';
export const SUMMARY_WORKFLOW = 'background-summary';
const PROMPT = 'Write one plain sentence saying what this project is and what it is built with. Use only the graph lines in Inputs; do not guess.';

export const summaryDefinition = (profileId: string): WorkflowDefinition => ({
  schemaVersion: 1,
  inputs: { type: 'object', properties: { project: { type: 'string' }, graph: { type: 'string' } } },
  outputs: { type: 'object', properties: {} },
  state: { summary: { schema: { type: 'string' }, reducer: 'last' } },
  entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: SUMMARY_NODE, type: 'model.call', config: { profileId, prompt: PROMPT, output: 'summary' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: SUMMARY_NODE, toPort: 'in' },
    { from: SUMMARY_NODE, fromPort: 'next', to: 'end', toPort: 'in' },
  ],
});

const workflowIdFor = (workflow: string, profileId: string) => `${workflow}-${createHash('sha256').update(profileId).digest('hex').slice(0, 16)}`;

// One published workflow per kind of work and model profile under an id derived from them, so callers cannot make two and a person's own workflow with the same name is never run or changed.
export function ensureWorkflow(workflows: Pick<WorkflowStore, 'ensurePublished'>, workflow: string, title: string, profileId: string, definition: WorkflowDefinition): Promise<string> {
  return workflows.ensurePublished(workflowIdFor(workflow, profileId), `${title} (${profileId})`, SYSTEM_SCOPE, localOwner().id, definition);
}

export const ensureSummaryWorkflow = (workflows: Pick<WorkflowStore, 'ensurePublished'>, profileId: string): Promise<string> =>
  ensureWorkflow(workflows, SUMMARY_WORKFLOW, 'Background summary', profileId, summaryDefinition(profileId));

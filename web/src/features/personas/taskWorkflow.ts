import type { WorkflowResponse } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';

// A one-step workflow: the persona does a task. prompt left out, the task is asked for at each run.
export async function taskWorkflow(persona: { id: string; name: string }, opts: { prompt?: string; projectId?: string; publish?: boolean }): Promise<string> {
  const made = await api<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: `${persona.name}: task` } });
  const id = made.workflow.id;
  const prompt = opts.prompt?.trim() ? opts.prompt.trim().replaceAll('{{', '{ {') : '{{ inputs.task }}';
  const definition = {
    schemaVersion: 1, inputs: { type: 'object', properties: { task: { type: 'string' } } }, outputs: { type: 'object', properties: {} },
    state: { result: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'task', type: 'agent.persona', config: { personaId: persona.id, prompt, output: 'result' } }, { id: 'end', type: 'flow.end', config: {} }],
    edges: [{ from: 'start', fromPort: 'next', to: 'task', toPort: 'in' }, { from: 'task', fromPort: 'next', to: 'end', toPort: 'in' }],
    ...(opts.projectId ? { settings: { projectId: opts.projectId } } : {}),
  };
  await api(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition, layout: { nodes: {} } } });
  if (opts.publish) await api(`/api/workflows/${id}/publish`, { method: 'POST' });
  return id;
}

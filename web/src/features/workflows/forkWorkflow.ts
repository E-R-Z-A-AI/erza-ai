import type { WorkflowResponse } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';

// A personal copy of a workflow's draft; the original is left exactly as it was.
export async function forkWorkflow(from: WorkflowResponse['workflow'], draft: WorkflowResponse['draft']): Promise<string> {
  const made = await api<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: `${from.name} (copy)` } });
  await api(`/api/workflows/${encodeURIComponent(made.workflow.id)}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: draft.definition, layout: draft.layout } });
  return made.workflow.id;
}

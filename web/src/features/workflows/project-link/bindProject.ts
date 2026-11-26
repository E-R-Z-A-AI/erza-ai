import type { WorkflowDefinition, WorkflowPublishResponse, WorkflowResponse, WorkflowVersion } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';

export type Bound = 'live' | 'approval' | 'draft' | 'unpublished';

export const withProject = (def: WorkflowDefinition, projectId: string | undefined): WorkflowDefinition => {
  const { settings: was, ...rest } = def;
  const settings = Object.fromEntries(Object.entries({ ...was, projectId }).filter(([, v]) => v !== undefined));
  return Object.keys(settings).length ? { ...rest, settings } : rest;
};

export const boundNote = (how: Bound, project: string): string => ({
  live: `Now runs in ${project}.`,
  approval: `Saved to the draft. Open the workflow and approve the new version to make ${project} live.`,
  draft: `Saved to the draft. It has other unpublished changes, so publish it in the editor to make ${project} live.`,
  unpublished: `Saved to the draft. Publish it in the editor and it runs in ${project}.`,
})[how];

export async function bindProject(workflowId: string, projectId: string | undefined): Promise<Bound> {
  const base = `/api/workflows/${encodeURIComponent(workflowId)}`;
  const got = await api<WorkflowResponse>(base);
  const next = withProject(got.draft.definition as WorkflowDefinition, projectId);
  await api(`${base}/draft`, { method: 'PUT', body: { revision: got.draft.revision, definition: next, layout: got.draft.layout } });
  const published = got.workflow.publishedVersionId;
  if (!published) return 'unpublished';
  const was = (await api<{ version: WorkflowVersion }>(`${base}/versions/${published}`)).version.definition;
  if (JSON.stringify(withProject(was, projectId)) !== JSON.stringify(next)) return 'draft';
  try {
    const r = await api<WorkflowPublishResponse>(`${base}/publish`, { method: 'POST' });
    return r.approval === 'required' ? 'approval' : 'live';
  } catch { return 'draft'; }
}

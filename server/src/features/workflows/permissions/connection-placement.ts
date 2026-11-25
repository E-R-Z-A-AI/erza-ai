import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';

type Placed = (connectionId: string, projectId: string | null) => boolean;

export const appsUsed = (def: WorkflowDefinition): string[] =>
  [...new Set(def.nodes.filter((n) => n.type === 'service.action').map((n) => (n.config as { connection?: string } | undefined)?.connection).filter((c): c is string => typeof c === 'string' && c !== ''))];

export const placementSentence = (connectionId: string, projectId: string | null): string =>
  projectId
    ? `The app account ${connectionId} is not usable in this project. Change where it is usable on the Apps screen.`
    : `The app account ${connectionId} is limited to some projects, so a workflow with no project cannot use it. Name a project for the workflow, or make the account usable everywhere.`;

// At publish: every account the steps name must be usable where the workflow runs.
export function placementRefusal(def: WorkflowDefinition, placed: Placed): string | null {
  const projectId = def.settings?.projectId ?? null;
  const bad = appsUsed(def).find((id) => !placed(id, projectId));
  return bad ? placementSentence(bad, projectId) : null;
}

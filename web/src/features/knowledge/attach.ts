import { attachTarget, attachTo, openSessionNext, readDraft, saveDraft, withSources, type Source } from '../../shared/draft.ts';

export type { Source };

// Lists the files in the next message of the conversation Knowledge was opened from, or of the project's new chat.
export function attachSources(projectId: string, sources: Source[], onGo: (view: string, projectId?: string | null) => void): void {
  const target = attachTarget(projectId);
  const scope = target ? `session:${target}` : projectId;
  saveDraft(scope, withSources(readDraft(scope), sources));
  attachTo(projectId, null);
  if (target) openSessionNext(projectId, target);
  onGo('sessions', projectId);
}

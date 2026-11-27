import type { InboxItem } from '../../../../contracts/inbox.ts';
import type { ScopeApprovals } from './service.ts';

export const SCOPE_FOCUS = 'scope-request:';

// The decision itself is made in the review the row opens, where the exact change is shown; nothing here approves.
export async function scopeInboxItems(approvals: ScopeApprovals, name: (projectId: string) => string | null): Promise<InboxItem[]> {
  return (await approvals.all()).map((r): InboxItem => {
    const usable = r.paths.filter((p) => p.ok).length;
    return {
      id: `${SCOPE_FOCUS}${r.cardId}:${r.fingerprint}`, kind: 'approval', projectId: r.projectId, projectName: name(r.projectId),
      title: `${r.ref} asks to write ${r.paths.length === 1 ? 'one more path' : `${r.paths.length || 'other'} more paths`}`,
      detail: `${r.taskTitle}: ${usable} of ${r.paths.length} can be added. Read the agent's reason and the exact change before you decide.`,
      since: r.since, tone: 'warn',
      open: { label: 'Review', view: 'inbox', projectId: r.projectId, focus: `${SCOPE_FOCUS}${r.cardId}` },
      action: null, dismiss: null,
    };
  });
}

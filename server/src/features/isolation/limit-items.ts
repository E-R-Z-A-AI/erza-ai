import type { InboxItem } from '../../../../contracts/inbox.ts';
import type { Isolation } from './isolation.ts';

export const COPY_LIMIT_ID = 'copy-limit';

export async function copyLimitItems(isolation: Isolation, shown: number): Promise<InboxItem[]> {
  const full = await isolation.atLimit();
  if (!full) return [];
  const lines = full.copies.slice(0, shown).map((c) => `${c.branch}: ${c.why}`);
  return [{
    id: COPY_LIMIT_ID, kind: 'health', projectId: null, projectName: null,
    title: `All ${full.limit} separate copies are in use, so new work cannot start`,
    detail: `${lines.join('; ')}${full.copies.length > shown ? `; and ${full.copies.length - shown} more` : ''}. Merge, keep or discard a copy you no longer need.`,
    since: full.since, tone: 'bad',
    open: { label: 'Open the copies', view: 'projects', projectId: null }, action: null, dismiss: null,
  }];
}

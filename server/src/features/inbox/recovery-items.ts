import type { InboxItem } from '../../../../contracts/api.ts';
import type { RecoveryEntry } from '../../shared/infrastructure/database/index.ts';
import { DISMISS } from './sources.ts';

const NAMES = { 'structured-database': 'structured database', 'session-search-index': 'search index of past conversations' } as const;

// Never worded as the original: it says a new store began, where the old one went and how to get it back.
export function recoveryItems(entries: RecoveryEntry[]): InboxItem[] {
  return entries.map((e): InboxItem => {
    const name = NAMES[e.subject];
    const id = `store-recovery:${e.id}`;
    const restore = e.quarantine ? ` To get it back: stop ERZA, rename ${e.original} (the new one) to another name, move ${e.quarantine} to ${e.original}, then start ERZA. If it is still damaged, ERZA sets it aside again. Dismissing this notice never deletes it.` : '';
    const detail = e.state === 'unavailable'
      ? `The ${name} could not be opened and is unavailable. ${e.reason ?? ''} Nothing was deleted.${restore}`
      : `The ${name} could not be opened (${e.message}). This is a NEW, EMPTY one, not the original: what the old one held is not in it. The old one was moved, not deleted, to ${e.quarantine}.${restore}`;
    return {
      id, kind: 'health', projectId: null, projectName: null,
      title: e.state === 'unavailable' ? `The ${name} is unavailable` : `ERZA started a new, empty ${name}`,
      detail: detail.replace(/\s+/g, ' ').trim(), since: e.at, tone: 'bad', open: { label: 'Open Settings', view: 'settings', projectId: null }, action: null, dismiss: DISMISS(id),
    };
  });
}

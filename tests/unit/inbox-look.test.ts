import { expect, test } from 'vitest';
import type { InboxItem } from '../../contracts/api.ts';
import { grants, lookOfItem } from '../../web/src/features/inbox/look.ts';

const item = (id: string, kind = 'proposal'): InboxItem => ({ id, kind, projectId: 'p', projectName: 'P', title: 't', detail: '', since: '2026-01-01T00:00:00Z', tone: 'neutral' } as InboxItem);

test('the background-work question is not stamped as a kit proposal', () => {
  expect(lookOfItem(item('background-consent:p', 'background')).label).toBe('Background work');
  expect(lookOfItem(item('proposal:p:.agents/proposals/inbox/a.md')).label).toBe('Kit proposal');
});

test('only an answer that allows or approves counts as a grant', () => {
  const call = (decision?: string) => ({ label: 'x', done: 'y', method: 'POST' as const, path: '/p', ...(decision ? { body: { decision } } : {}) });
  for (const d of ['allow', 'allow-session', 'approve']) expect(grants(call(d))).toBe(true);
  for (const d of ['deny', 'reject', undefined]) expect(grants(call(d))).toBe(false);
});

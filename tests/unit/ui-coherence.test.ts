import { describe, expect, it } from 'vitest';
import { isStoppedSession, type InboxResponse } from '../../contracts/api.ts';
import { countsWithout } from '../../web/src/features/inbox/count.ts';
import { groupConversations } from '../../web/src/features/sessions/listGroups.ts';

describe('inbox chip counts', () => {
  it('leave out items settled in this tab that still wait out their Undo', () => {
    const data = { items: [{ id: 'a', kind: 'card' }, { id: 'b', kind: 'card' }, { id: 'c', kind: 'note' }], counts: { card: 5, note: 1 } } as unknown as InboxResponse;
    expect(countsWithout(data, new Set(['a', 'c']))).toMatchObject({ card: 4, note: 0 });
  });
});

describe('stopped chats', () => {
  it('are failed, cancelled, interrupted or limited, and nothing else', () => {
    for (const s of ['failed', 'cancelled', 'interrupted', 'limited']) expect(isStoppedSession(s)).toBe(true);
    for (const s of ['completed', 'running', 'awaiting-approval']) expect(isStoppedSession(s)).toBe(false);
  });
});

describe('the chat list', () => {
  const at = '2026-01-01T00:00:00.000Z';
  it('shows a pinned chat that waits for you under Needs me, not only under Pinned', () => {
    const groups = groupConversations([{ id: 'w', status: 'awaiting-approval', updatedAt: at }, { id: 'p', status: 'completed', updatedAt: at }], new Set(['w', 'p']), new Date(at));
    expect(groups.map((g) => [g.title, g.sessions.map((s) => s.id)])).toEqual([['Pinned', ['p']], ['Needs me', ['w']]]);
  });
});

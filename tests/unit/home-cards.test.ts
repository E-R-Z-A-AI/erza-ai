import { describe, expect, it } from 'vitest';
import { buildCards, itemsOf, MEMORIES } from '../../web/src/features/inbox/fold.ts';
import type { InboxItem } from '../../contracts/api.ts';

const item = (id: string, over: Partial<InboxItem> = {}): InboxItem => ({
  id, kind: 'note', projectId: 'p', projectName: 'P', title: id, detail: '', since: '2026-11-18T09:00:00Z', tone: 'neutral',
  open: { label: 'Open', view: 'inbox', projectId: 'p' }, action: null, dismiss: null, ...over,
});
const remember = { label: 'Remember', done: 'Remembered', method: 'POST', path: '/x' } as const;

describe('decision cards', () => {
  it('folds identical lines into one card and several memories into one, and splits them again on request', () => {
    const same = [item('a', { title: 'Same' }), item('b', { title: 'Same' })];
    const memories = [item('m1', { kind: 'memory', action: remember }), item('m2', { kind: 'memory', action: remember })];
    const all = [...same, ...memories, item('z')];
    const cards = buildCards(all, new Set());
    expect(cards.map((c) => c.id)).toEqual(['a', MEMORIES, 'z']);
    expect(itemsOf(cards[0]).map((i) => i.id)).toEqual(['a', 'b']);
    expect(itemsOf(cards[1]).map((i) => i.id)).toEqual(['m1', 'm2']);
    expect(buildCards(all, new Set(['a', MEMORIES])).map((c) => c.id)).toEqual(['a', 'b', 'm1', 'm2', 'z']);
  });
});

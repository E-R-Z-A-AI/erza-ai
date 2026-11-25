import { describe, expect, it } from 'vitest';
import type { InboxItem } from '../../contracts/api.ts';
import { folded, mergeRepeats } from '../../web/src/features/inbox/fold.ts';

const item = (id: string, kind: string) => ({ id, kind }) as unknown as InboxItem;
const ids = (lines: ReturnType<typeof folded<InboxItem>>) => lines.map((l) => ('more' in l ? `+${l.more} ${l.kind}` : l.id));

describe('folding the Inbox by kind', () => {
  it('keeps the first of each kind in place and folds the rest after the last shown', () => {
    const items = [item('a1', 'approval'), item('m1', 'memory'), item('a2', 'approval'), item('a3', 'approval'), item('m2', 'memory'), item('a4', 'approval')];
    expect(ids(folded(items, 2))).toEqual(['a1', 'm1', 'a2', '+2 approval', 'm2']);
  });

  it('adds no line when a kind fits, and folds nothing without a cap', () => {
    const items = [item('a1', 'approval'), item('a2', 'approval')];
    expect(ids(folded(items, 2))).toEqual(['a1', 'a2']);
    expect(ids(folded(items, Infinity))).toEqual(['a1', 'a2']);
  });
});

describe('merging identical lines', () => {
  const line = (id: string, title: string, detail = 'd') => ({ id, kind: 'note', projectId: null, title, detail, action: null, open: { view: 'inbox' } }) as unknown as InboxItem;

  it('stands one line for lines that say the same thing, keeping the order and every id', () => {
    const merged = mergeRepeats([line('a', 'Say OK only.'), line('b', 'Other'), line('c', 'Say OK only.'), line('d', 'Say OK only.')]);
    expect(merged.map((m) => m.id)).toEqual(['a', 'b']);
    expect(merged[0].repeats?.map((r) => r.id)).toEqual(['a', 'c', 'd']);
    expect(merged[1].repeats).toBeUndefined();
  });

  it('keeps lines apart when their detail differs', () => {
    expect(mergeRepeats([line('a', 'Same', 'one'), line('b', 'Same', 'two')]).map((m) => m.id)).toEqual(['a', 'b']);
  });
});

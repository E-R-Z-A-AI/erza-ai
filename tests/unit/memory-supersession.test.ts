import { describe, expect, it } from 'vitest';
import type { MemoryEntry } from '../../contracts/api.ts';
import { likelyUpdate } from '../../server/src/features/memory/supersession.ts';

const entry = (over: Partial<MemoryEntry>): MemoryEntry => ({ id: 'e1', kind: 'fact', text: 'The launch is in March for the new site', projectId: null, ...over }) as MemoryEntry;

describe('likelyUpdate', () => {
  const c = { text: 'The launch is in April for the new site', kind: 'fact' as const, projectId: null };
  it('finds a current entry of the same kind and project with most words shared', () => {
    expect(likelyUpdate(c, [entry({})], 0.5)?.entry.id).toBe('e1');
  });
  it('ignores another kind or project', () => {
    expect(likelyUpdate(c, [entry({ kind: 'decision' }), entry({ projectId: 'p' })], 0.5)).toBeUndefined();
  });
  it('ignores a text with little in common', () => {
    expect(likelyUpdate({ ...c, text: 'Answer in short paragraphs' }, [entry({})], 0.5)).toBeUndefined();
  });
  it('picks the closest of several', () => {
    const best = likelyUpdate(c, [entry({ id: 'far', text: 'The launch site' }), entry({ id: 'near' })], 0.3);
    expect(best?.entry.id).toBe('near');
  });
});

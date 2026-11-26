import { describe, expect, it } from 'vitest';
import { itemCopy } from '../../server/src/features/workflows/engine/item-copy.ts';

function world(copies: number) {
  const prepared: unknown[] = [];
  const copy = itemCopy({
    runs: { get: async (id: string) => (id === 'item' ? { parentRunId: 'parent', item: { cardId: 'c1' } } : { parentRunId: null }) as never },
    isolation: { prepare: (async (...a: unknown[]) => { prepared.push(a); return { sessionId: 's1', cwd: 'D:/copies/p-1', reused: copies > 0 }; }) as never, release: async () => {}, ofRuns: () => Array.from({ length: copies }) as never },
    prefix: 'card', segment: 'run', audit: () => {},
  });
  const ask = (existing?: boolean) => copy({ runId: 'item', project: { id: 'p' } as never, item: { index: 0, cardId: 'c1' } as never, name: 'review', ...(existing ? { existing } : {}) });
  return { ask, prepared };
}

describe("an item's copy for a step that only reads", () => {
  it('is not made when no writing step made one yet, so nothing is left behind', async () => {
    const w = world(0);
    expect(await w.ask(true)).toBeNull();
    expect(w.prepared).toHaveLength(0);
  });

  it("reuses the builder's copy when there is one", async () => {
    const w = world(1);
    expect(await w.ask(true)).toEqual({ cwd: 'D:/copies/p-1' });
    expect(w.prepared).toHaveLength(1);
  });

  it('a writing step still makes the copy', async () => {
    const w = world(0);
    expect(await w.ask()).toMatchObject({ cwd: 'D:/copies/p-1', id: 's1' });
  });
});

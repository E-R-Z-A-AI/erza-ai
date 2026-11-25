import { describe, expect, it } from 'vitest';
import { IndexQueue } from '../../server/src/features/knowledge/index.ts';
import type { KnowledgeSearch, SearchProject } from '../../server/src/features/knowledge/search/service.ts';

const project = (id: string) => ({ id, path: `/p/${id}` }) as SearchProject;

describe('IndexQueue.warm', () => {
  it('brings each project up to date in order, one at a time, and goes on past a failure', async () => {
    const order: string[] = [];
    let running = 0;
    let most = 0;
    const search = {
      ready: async (p: SearchProject) => {
        running++; most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        order.push(p.id);
        if (p.id === 'b') throw new Error('unreadable');
      },
      reindex: async () => ({}),
    } as unknown as KnowledgeSearch;
    await new IndexQueue(search).warm([project('a'), project('b'), project('c')]);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(most).toBe(1);
  });

  it('waits for a first index that is already running before warming', async () => {
    const order: string[] = [];
    const search = {
      ready: async (p: SearchProject) => { order.push(`ready ${p.id}`); },
      reindex: async (p: SearchProject) => { await new Promise((r) => setTimeout(r, 10)); order.push(`index ${p.id}`); return {}; },
    } as unknown as KnowledgeSearch;
    const queue = new IndexQueue(search);
    queue.enqueue(project('new'));
    await queue.warm([project('old')]);
    expect(order).toEqual(['index new', 'ready old']);
  });
});

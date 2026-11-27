import { describe, expect, it } from 'vitest';
import { projectBindings } from '../../server/src/features/workflows/engine/project-wiring.ts';

function world(free: { copies: number; slots: number }, readyIds: string[]) {
  return projectBindings({
    root: () => 'C:/proj', limits: { commentChars: 500 } as never, listFiles: (async () => []) as never, kit: { find: () => null } as never, label: (_p: string, n: number) => `P-${n}`,
    board: { list: async () => readyIds.map((id, i) => ({ id, number: i + 1, title: id, links: {} })) } as never,
    work: { ready: async () => readyIds, freeSlots: () => free.slots, freeCopies: () => free.copies, undeclared: 'parallel' } as never,
    audit: () => {}, children: async () => [], cardOf: async () => null, rootOf: async (id: string) => id, runBranch: (id: string) => id, db: (async () => ({})) as never,
  });
}
const ask = (b: ReturnType<typeof world>, running: string[] = []) => b.ready!({ runId: 'r', projectId: 'p', running, ...(running.length ? { exclude: running } : {}) } as never);

describe('picking ready cards for a loop', () => {
  it('says why when cards are ready but every copy is in use, instead of ending the loop as if all were done', async () => {
    await expect(ask(world({ copies: 0, slots: 5 }, ['a', 'b']))).rejects.toThrow('2 cards are ready, but none can start: every separate copy is in use');
  });

  it('names the session slots when those are what is full', async () => {
    await expect(ask(world({ copies: 5, slots: 0 }, ['a']))).rejects.toThrow('1 card is ready, but none can start: every session slot is taken');
  });

  it('waits quietly while cards of this run are still going, and picks nothing when nothing is ready', async () => {
    await expect(ask(world({ copies: 0, slots: 5 }, ['a']), ['x'])).resolves.toEqual([]);
    await expect(ask(world({ copies: 5, slots: 5 }, []))).resolves.toEqual([]);
  });

  it('a refill with nothing running waits for the merge to free copies instead of failing the run', async () => {
    const b = world({ copies: 0, slots: 5 }, ['a']);
    await expect(b.ready!({ runId: 'r', projectId: 'p', running: [], exclude: [] } as never)).resolves.toEqual([]);
  });

  it('picks ready cards up to the free copies', async () => {
    expect((await ask(world({ copies: 1, slots: 5 }, ['a', 'b']))).map((c: { cardId: string }) => c.cardId)).toEqual(['a']);
  });
});

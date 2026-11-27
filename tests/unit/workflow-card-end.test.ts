import { describe, expect, it } from 'vitest';
import { projectBindings } from '../../server/src/features/workflows/engine/project-wiring.ts';

function world() {
  const settled: string[] = [];
  const ended: string[] = [];
  const dropped: string[] = [];
  const bindings = projectBindings({
    root: () => 'C:/proj', limits: { commentChars: 500 } as never, listFiles: (async () => []) as never, kit: {} as never, label: () => 'P-1',
    board: { get: async () => ({ id: 'c1' }), settle: async (_p: string, card: string, to: string) => { settled.push(`${card}:${to}`); }, comment: async () => {} } as never,
    work: { ended: async (_p: string, card: string, to: string) => { ended.push(`${card}:${to}`); return true; }, dropEmpty: async (runId: string) => { dropped.push(runId); return 1; } } as never,
    audit: () => {}, children: async () => [], cardOf: async () => null, rootOf: async (id: string) => id, runBranch: (id: string) => id, db: (async () => ({})) as never,
  });
  return { bindings, settled, ended, dropped };
}

describe("a card at its item run's end", () => {
  it('a finished run hands its card to review', async () => {
    const w = world();
    await w.bindings.ended!({ runId: 'r1', projectId: 'p', cardId: 'c1', outcome: 'finished', reason: null, sessions: [] });
    expect(w.ended).toEqual(['c1:in_review']);
  });

  it('a card the run itself blocked stays blocked when the run finishes', async () => {
    const w = world();
    await w.bindings.changeCard({ runId: 'r2', projectId: 'p', cardId: 'c1', status: 'blocked', reason: 'the plan was unclear' });
    await w.bindings.ended!({ runId: 'r2', projectId: 'p', cardId: 'c1', outcome: 'finished', reason: null, sessions: [] });
    expect(w.settled).toEqual(['c1:blocked']);
    expect(w.ended).toEqual([]);
  });

  it('a run that fails after moving its card still blocks it, and another run is not affected', async () => {
    const w = world();
    await w.bindings.changeCard({ runId: 'r3', projectId: 'p', cardId: 'c1', status: 'in_review' });
    await w.bindings.ended!({ runId: 'r3', projectId: 'p', cardId: 'c1', outcome: 'failed', reason: 'boom', sessions: [] });
    await w.bindings.ended!({ runId: 'r4', projectId: 'p', cardId: 'c1', outcome: 'finished', reason: null, sessions: [] });
    expect(w.ended).toEqual(['c1:blocked', 'c1:in_review']);
  });

  it("releases the empty copies of an item that was cancelled or failed, and leaves a finished item's copy for its merge", async () => {
    const w = world();
    await w.bindings.ended!({ runId: 'r5', projectId: 'p', cardId: 'c1', outcome: 'cancelled', reason: 'stopped', sessions: [] });
    await w.bindings.ended!({ runId: 'r6', projectId: 'p', cardId: 'c1', outcome: 'failed', reason: 'boom', sessions: [] });
    await w.bindings.ended!({ runId: 'r7', projectId: 'p', cardId: 'c1', outcome: 'finished', reason: null, sessions: [] });
    expect(w.dropped).toEqual(['r5', 'r6']);
  });
});

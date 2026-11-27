import { describe, expect, it } from 'vitest';
import { projectBindings } from '../../server/src/features/workflows/engine/project-wiring.ts';

function world(held: number) {
  const said: string[] = [];
  const reasons: (string | null)[] = [];
  const audits: string[] = [];
  const bindings = projectBindings({
    root: () => 'C:/proj', limits: { commentChars: 40, commentsMax: 3 } as never, listFiles: (async () => []) as never, kit: {} as never, label: () => 'P-1',
    board: { get: async () => ({ id: 'c1' }), settle: async (_p: string, _c: string, _to: string, reason: string | null) => { reasons.push(reason); }, comment: async (_p: string, _c: string, text: string) => { said.push(text); }, comments: async () => ({ items: Array.from({ length: held }, () => ({ at: '', text: 'x', kind: 'comment' })), next: null }) } as never,
    audit: (a: { action: string }) => { audits.push(a.action); }, children: async () => [], cardOf: async () => null, rootOf: async (id: string) => id, runBranch: (id: string) => id, db: (async () => ({})) as never,
  });
  return { bindings, said, reasons, audits };
}

describe('text a workflow writes to a card', () => {
  it('hides secrets in the comment and the reason, and cuts both to the limit', async () => {
    const w = world(0);
    await w.bindings.changeCard({ runId: 'r', projectId: 'p', cardId: 'c1', status: 'blocked', reason: 'token=abcdef123456789', comment: `password=hunter2hunter2 ${'y'.repeat(100)}` });
    expect(w.reasons[0]).not.toContain('abcdef123456789');
    expect(w.said[0]).not.toContain('hunter2hunter2');
    expect(w.said[0].length).toBeLessThanOrEqual(40);
  });

  it('adds no comment to a card that already holds the most the board allows, and says so in the audit', async () => {
    const w = world(3);
    await w.bindings.changeCard({ runId: 'r', projectId: 'p', cardId: 'c1', comment: 'one more' });
    expect(w.said).toEqual([]);
    expect(w.audits).toContain('card comment skipped');
  });
});

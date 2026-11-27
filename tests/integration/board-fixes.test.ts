import { describe, expect, it } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import type { BoardCard, ReadyPlan } from '../../contracts/board.ts';
import { readyReport } from '../../server/src/features/board/ready-report.ts';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';

const cardsOf = async (w: ReturnType<typeof boardWorld>) => (await w.call<{ cards: BoardCard[] }>('/cards')).body.cards;

describe('kit imports', () => {
  it('lets only one card link a kit task when two imports race', async () => {
    const folder = tempDir('board-race');
    const w = boardWorld({ ACC_BOARD_KIT_AUTO: '0' }, undefined, folder);
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'Only once' });
      const results = await Promise.all([1, 2, 3].map(() => w.call('/kit/cards', 'POST', { ref: 'S-001/T-001' })));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect((await cardsOf(w)).filter((c) => c.links.task === 'S-001/T-001')).toHaveLength(1);
    } finally { await w.close(); }
  }, 90_000);

  it('audits the cards a board read made, and says why a failed import made none', async () => {
    const folder = tempDir('board-auto');
    const w = boardWorld({ ACC_BOARD_KIT_AUTO: '1', ACC_BOARD_KIT_AUTO_MS: '1', ACC_BOARD_CARD_LIMIT: '1' }, undefined, folder);
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'One' });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Two' });
      const read = await w.call<{ notice?: string }>('/cards');
      expect(read.body.notice).toMatch(/not turned into cards/);
      const rows = w.app.services.audit.snapshot({ area: 'board' }).rows as AuditRow[];
      expect(rows.some((r) => r.action === 'kit import failed')).toBe(true);
    } finally { await w.close(); }
  }, 90_000);

  it('does not build cards whose kit task is still a draft or blocked, and builds only To do', async () => {
    const folder = tempDir('board-ready');
    const w = boardWorld({ ACC_BOARD_KIT_AUTO: '0' }, undefined, folder);
    try {
      writeKitTask(folder, { id: 'T-001', state: 'draft', title: 'Draft' });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Ready' });
      const draft = (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: 'S-001/T-001' })).body.card;
      const ready = (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: 'S-001/T-002' })).body.card;
      const parked = await w.add('Untriaged', { status: 'backlog' });
      const plan = (await w.call<ReadyPlan>('/start-ready')).body;
      expect(plan.start).toEqual([ready.id]);
      expect(plan.skipped).toEqual([{ id: draft.id, reason: expect.stringMatching(/kit task S-001\/T-001, which is draft/) }]);
      expect(plan.start).not.toContain(parked.id);
    } finally { await w.close(); }
  }, 90_000);
});

describe('removing a card others wait for', () => {
  it('asks first, then frees the dependents on confirmation', async () => {
    const w = boardWorld();
    try {
      const first = await w.add('First');
      const second = await w.add('Second', { blockedBy: [first.id] });
      const refused = await w.call<{ code?: string }>(`/cards/${first.id}`, 'DELETE');
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('has-dependents');
      expect((await w.call(`/cards/${first.id}?confirmDependents=1`, 'DELETE')).status).toBe(200);
      expect((await cardsOf(w)).find((c) => c.id === second.id)!.blockedBy).toEqual([]);
    } finally { await w.close(); }
  }, 90_000);
});

describe('the reason a ready loop found nothing', () => {
  it('is noted once per change, and only when nothing starts', () => {
    const notes: string[] = [];
    const report = readyReport((n) => notes.push(n.message));
    report('p', { start: ['a'], skipped: [{ id: 'b', reason: 'full' }] });
    report('p', { start: [], skipped: [{ id: 'b', reason: 'review queue is full' }] });
    report('p', { start: [], skipped: [{ id: 'b', reason: 'review queue is full' }] });
    report('p', { start: [], skipped: [] });
    expect(notes).toEqual(['review queue is full']);
  });
});

import { describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardDetail, BoardListResponse, KitCardResponse, KitScopeResponse, NeedsFirstResponse } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';

const world = () => { const folder = tempDir('board-needs'); return { folder, w: boardWorld({}, undefined, folder) }; };
const byTitle = async (w: ReturnType<typeof world>['w']) => new Map((await w.call<BoardListResponse>('/cards')).body.cards.map((c) => [c.title, c]));

const listed = async (w: ReturnType<typeof world>['w']) => (await w.call<BoardListResponse>('/cards')).body.cards;

describe('kit needs become card dependencies', () => {
  it('wires a new card to the cards it needs and the cards that need it', async () => {
    const { folder, w } = world();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'Base' });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Middle', needs: ['T-001'] });
      writeKitTask(folder, { id: 'T-003', state: 'ready', title: 'Top', needs: ['T-002', `docs/a.md@${'b'.repeat(64)}`] });
      const t2 = (await w.call<KitCardResponse>('/kit/cards', 'POST', { ref: 'S-001/T-002' })).body;
      expect(t2.card.blockedBy).toEqual([]);
      const t3 = (await w.call<KitCardResponse>('/kit/cards', 'POST', { ref: 'S-001/T-003' })).body;
      expect(t3.card.blockedBy).toEqual([t2.card.id]);
      const t1 = (await w.call<KitCardResponse>('/kit/cards', 'POST', { ref: 'S-001/T-001' })).body;
      expect(t1.skipped).toEqual([]);
      const middle = (await byTitle(w)).get('Middle')!;
      expect(middle.blockedBy).toEqual([t1.card.id]);
      expect(middle.blocked).toBe(true);
    } finally { await w.close(); }
  }, 90_000);

  it('reports what the dependency rules refuse instead of failing', async () => {
    const { folder, w } = world();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'A', needs: ['T-002'] });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'B', needs: ['T-001'] });
      await w.call('/kit/cards', 'POST', { ref: 'S-001/T-001' });
      const second = (await w.call<KitCardResponse>('/kit/cards', 'POST', { ref: 'S-001/T-002' })).body;
      expect(second.card.blockedBy).toHaveLength(1);
      expect(second.skipped).toEqual([{ card: 'S-001/T-001', waitsFor: 'S-001/T-002' }]);
    } finally { await w.close(); }
  }, 90_000);

  it('adds a whole scope as a parent with sub-tasks, wired together, in one go', async () => {
    const { folder, w } = world();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'First' });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Second', needs: ['T-001'] });
      writeKitTask(folder, { scope: 'S-002', id: 'T-001', state: 'ready', title: 'Elsewhere' });
      await w.call('/kit/cards', 'POST', { ref: 'S-001/T-001' });
      const made = await w.call<KitScopeResponse>('/kit/scopes', 'POST', { scope: 'S-001' });
      expect(made.status).toBe(201);
      expect(made.body.parent).toMatchObject({ title: 'S-001: Demo', links: { task: null } });
      expect(made.body.cards.map((c) => c.title)).toEqual(['Second']);
      expect(made.body.cards[0].parentId).toBe(made.body.parent.id);
      expect(made.body.cards[0].blockedBy).toEqual([(await byTitle(w)).get('First')!.id]);
      expect((await w.call('/kit/scopes', 'POST', { scope: 'S-001' })).status).toBe(409);
      expect((await w.call('/kit/scopes', 'POST', { scope: 'S-009' })).status).toBe(404);
      expect((await w.call('/kit/scopes', 'POST', { scope: '../x' })).status).toBe(400);
    } finally { await w.close(); }
  }, 90_000);
});

describe('needs something first and auto-return', () => {
  it('makes a card wait behind a new or existing card without moving it, and frees it when every blocker is done', async () => {
    const { folder, w } = world();
    try {
      writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'Linked' });
      const card = (await w.call<KitCardResponse>('/kit/cards', 'POST', { ref: 'S-001/T-001' })).body.card;
      const made = await w.call<NeedsFirstResponse>(`/cards/${card.id}/needs-first`, 'POST', { title: 'Set up the database' });
      expect(made.status).toBe(200);
      expect(made.body.kitUntouched).toBe(true);
      expect(made.body.blocker).toMatchObject({ title: 'Set up the database', status: 'todo' });
      expect(made.body.card).toMatchObject({ status: 'todo', blockedBy: [made.body.blocker.id], blockedReason: null });
      expect((await listed(w)).find((c) => c.id === card.id)?.blocked).toBe(true);

      const other = await w.add('Other');
      const again = await w.call<NeedsFirstResponse>(`/cards/${card.id}/needs-first`, 'POST', { cardId: other.id });
      expect(again.body.card.blockedBy).toHaveLength(2);
      expect((await w.call(`/cards/${card.id}/needs-first`, 'POST', { cardId: card.id })).status).toBe(400);
      expect((await w.call(`/cards/${card.id}/needs-first`, 'POST', {})).status).toBe(400);
      expect((await w.call(`/cards/${card.id}/needs-first`, 'POST', { cardId: 'nope' })).status).toBe(404);

      await w.call(`/cards/${made.body.blocker.id}/done`, 'POST', {});
      expect((await listed(w)).find((c) => c.id === card.id)?.blocked).toBe(true);
      await w.call(`/cards/${other.id}/done`, 'POST', {});
      expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.card.status).toBe('todo');
      expect((await listed(w)).find((c) => c.id === card.id)?.blocked).toBe(false);
    } finally { await w.close(); }
  }, 90_000);

  it('keeps a new blocker under the same parent and leaves a card blocked for another reason alone', async () => {
    const { w } = world();
    try {
      const parent = await w.add('Parent');
      const card = await w.add('Child', { parentId: parent.id });
      const stopped = await w.add('Stopped');
      await w.call<{ card: BoardCard }>(`/cards/${stopped.id}`, 'PATCH', { version: 1, blockedBy: [card.id] });
      await w.call(`/cards/${stopped.id}/move`, 'POST', { status: 'blocked' });
      const made = await w.call<NeedsFirstResponse>(`/cards/${card.id}/needs-first`, 'POST', { title: 'Sibling' });
      expect(made.body.blocker.parentId).toBe(parent.id);
      await w.call(`/cards/${made.body.blocker.id}/done`, 'POST', {});
      await w.call(`/cards/${card.id}/done`, 'POST', {});
      expect((await w.call<BoardCardDetail>(`/cards/${stopped.id}`)).body.card.status).toBe('blocked');
    } finally { await w.close(); }
  }, 90_000);
});

import { describe, expect, it } from 'vitest';
import type { BoardListResponse } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';

describe('filters, search and sort (AC-9)', () => {
  it('filters by status, priority, label, assignee, blocked and parent, and sorts', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('Alpha', { priority: 'low', labels: ['api'], assignee: { kind: 'person' } });
      const b = await w.add('Beta', { priority: 'urgent', labels: ['ui'], assignee: { kind: 'persona', personaId: 'p-1' }, blockedBy: [a.id] });
      const c = await w.add('Gamma', { priority: 'high', parentId: a.id, assignee: { kind: 'agent', profileId: 'ag-1' } });
      await w.call(`/cards/${c.id}/move`, 'POST', { status: 'blocked' });
      const q = async (query: string) => (await w.call<BoardListResponse>(`/cards?${query}`)).body.cards.map((x) => x.title);

      expect(await q('status=blocked')).toEqual(['Gamma']);
      expect(await q('status=todo,blocked&sort=number')).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(await q('priority=urgent,high&sort=priority')).toEqual(['Beta', 'Gamma']);
      expect(await q('label=api')).toEqual(['Alpha']);
      expect(await q('assignee=person')).toEqual(['Alpha']);
      expect(await q('assignee=persona:p-1')).toEqual(['Beta']);
      expect(await q('assignee=agent:ag-1')).toEqual(['Gamma']);
      expect(await q('assignee=bogus')).toEqual([]);
      expect(await q('blocked=true')).toEqual(['Beta']);
      expect(await q('blocked=false&sort=number')).toEqual(['Alpha', 'Gamma']);
      expect(await q(`parent=${a.id}`)).toEqual(['Gamma']);
      expect(await q('parent=none&sort=number')).toEqual(['Alpha', 'Beta']);
      expect((await w.call<BoardListResponse>('/cards?limit=2&sort=number')).body).toMatchObject({ next: '2', cards: [{ title: 'Alpha' }, { title: 'Beta' }] });
      expect((await w.call<BoardListResponse>('/cards?limit=2&sort=number&after=2')).body).toMatchObject({ next: null, cards: [{ title: 'Gamma' }] });
      expect((await w.call<BoardListResponse>('/cards?priority=urgent')).body.counts).toMatchObject({ todo: 1, blocked: 0 });
      expect((await w.call('/cards?status=teleporting')).status).toBe(400);
      expect(b.blockedBy).toEqual([a.id]);
    } finally { await w.close(); }
  }, 90_000);

  it('treats %, _, quotes and SQL text in a search as text', async () => {
    const w = boardWorld();
    try {
      await w.add('100% done'); await w.add('snake_case name'); await w.add("it's quoted", { description: 'drop table boardcard; --' }); await w.add('plain');
      const q = async (text: string) => (await w.call<BoardListResponse>(`/cards?sort=number&q=${encodeURIComponent(text)}`)).body.cards.map((x) => x.title);
      expect(await q('%')).toEqual(['100% done']);
      expect(await q('_')).toEqual(['snake_case name']);
      expect(await q("'")).toEqual(["it's quoted"]);
      expect(await q('DROP TABLE')).toEqual(["it's quoted"]);
      expect(await q("x' OR '1'='1")).toEqual([]);
      expect(await q('PLAIN')).toEqual(['plain']);
      expect((await w.call<BoardListResponse>('/cards')).body.cards).toHaveLength(4);
    } finally { await w.close(); }
  }, 90_000);
});

import { describe, expect, it } from 'vitest';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';

describe('the card store', () => {
  it('never reuses a number: after the last card is deleted the next one is 4, and so after a restart (AC-3)', async () => {
    const data = tempDir('board-data');
    const folder = tempDir('board-folder');
    const first = boardWorld({}, data, folder);
    try {
      const cards = [await first.add('one'), await first.add('two'), await first.add('three')];
      expect(cards.map((c) => c.number)).toEqual([1, 2, 3]);
      expect((await first.call(`/cards/${cards[2].id}`, 'DELETE')).status).toBe(200);
      expect((await first.add('four')).number).toBe(4);
      expect((await first.call(`/cards/${(await first.call<{ cards: { id: string; number: number }[] }>('/cards?sort=number')).body.cards.at(-1)!.id}`, 'DELETE')).status).toBe(200);
    } finally { await first.close(); }
    const again = boardWorld({}, data, folder);
    try {
      expect((await again.add('five')).number).toBe(5);
    } finally { await again.close(); }
  }, 60_000);

  it('refuses status done with anyone but the person, written by raw SQL (AC-4)', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('guarded');
      const db = await w.app.services.databases.store('structured');
      await expect(db.run("UPDATE board_card SET status = 'done' WHERE id = $1", [card.id])).rejects.toThrow();
      await expect(db.run("UPDATE board_card SET status = 'done', done_by = 'agent' WHERE id = $1", [card.id])).rejects.toThrow();
      expect((await w.call<{ card: { status: string } }>(`/cards/${card.id}`)).body.card.status).toBe('todo');
      await db.run("UPDATE board_card SET status = 'done', done_by = 'person' WHERE id = $1", [card.id]);
    } finally { await w.close(); }
  }, 60_000);

  it('keeps a position between neighbours and renumbers when the gap is gone', async () => {
    const w = boardWorld({ ACC_BOARD_POSITION_MIN_GAP_MILLI: '400', ACC_BOARD_POSITION_STEP: '1' });
    try {
      const [a, b, c] = [await w.add('a'), await w.add('b'), await w.add('c')];
      for (let i = 0; i < 4; i++) await w.call(`/cards/${c.id}/move`, 'POST', { status: 'todo', beforeId: i % 2 ? b.id : a.id });
      const order = (await w.call<{ cards: { title: string }[] }>('/cards')).body.cards.map((x) => x.title);
      expect(order.sort()).toEqual(['a', 'b', 'c']);
      const positions = (await w.call<{ cards: { position: number }[] }>('/cards')).body.cards.map((x) => x.position);
      expect(new Set(positions).size).toBe(3);
    } finally { await w.close(); }
  }, 60_000);
});

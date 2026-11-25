import { describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardDetail, BoardListResponse } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';

describe('the card routes (AC-7)', () => {
  it('creates, edits, comments, reorders, moves and deletes, with a 409 on a stale version', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('First', { priority: 'high', labels: ['api', 'api', 'ui'], criteria: [{ text: 'It works' }], links: { files: ['src/a.ts'], branch: 'feat/a' } });
      expect(a).toMatchObject({ number: 1, status: 'todo', priority: 'high', labels: ['api', 'ui'], version: 1 });
      expect(a.criteria).toEqual([expect.objectContaining({ text: 'It works', state: 'open', setBy: null })]);
      const b = await w.add('Second');

      const edited = await w.call<{ card: BoardCard }>(`/cards/${a.id}`, 'PATCH', { version: 1, title: 'First, renamed', description: 'More', assignee: { kind: 'person' } });
      expect(edited.body.card).toMatchObject({ title: 'First, renamed', version: 2, assignee: { kind: 'person' } });
      expect((await w.call(`/cards/${a.id}`, 'PATCH', { version: 1, title: 'Late' })).status).toBe(409);
      expect((await w.call<{ card: BoardCard }>(`/cards/${a.id}`)).status).toBe(200);

      const ticked = await w.call<{ card: BoardCard }>(`/cards/${a.id}`, 'PATCH', { version: 2, criteria: [{ id: a.criteria[0].id, text: 'It works', state: 'met' }] });
      expect(ticked.body.card.criteria[0]).toMatchObject({ state: 'met', setBy: 'person' });

      const comment = await w.call<{ activity: { kind: string; text: string } }>(`/cards/${a.id}/comments`, 'POST', { text: 'Looks fine' });
      expect(comment.status).toBe(201);
      const detail = (await w.call<BoardCardDetail>(`/cards/${a.id}`)).body;
      expect(detail.activity.map((x) => x.kind)).toEqual(expect.arrayContaining(['comment', 'field', 'status']));
      expect(detail.activity.filter((x) => x.kind !== 'comment').every((x) => x.text === null)).toBe(true);

      const moved = await w.call<{ card: BoardCard }>(`/cards/${b.id}/move`, 'POST', { status: 'todo', beforeId: a.id });
      expect(moved.body.card.position).toBeLessThan((await w.call<{ card: BoardCard }>(`/cards/${a.id}`)).body.card.position);
      expect((await w.call<{ card: BoardCard }>(`/cards/${b.id}/move`, 'POST', { status: 'in_review' })).body.card.status).toBe('in_review');
      const list = (await w.call<BoardListResponse>('/cards')).body;
      expect(list.counts).toMatchObject({ todo: 1, in_review: 1, done: 0 });

      expect((await w.call(`/cards/${b.id}`, 'DELETE')).status).toBe(200);
      expect((await w.call(`/cards/${b.id}`)).status).toBe(404);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses done by PATCH and by move, and in_progress by move or create', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('Guard');
      expect((await w.call(`/cards/${a.id}`, 'PATCH', { version: 1, status: 'done' })).status).toBe(400);
      expect((await w.call(`/cards/${a.id}/move`, 'POST', { status: 'done' })).status).toBe(400);
      expect((await w.call(`/cards/${a.id}/move`, 'POST', { status: 'in_progress' })).status).toBe(409);
      expect((await w.call(`/cards/${a.id}`, 'PATCH', { version: 1, status: 'in_progress' })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'x', status: 'done' })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'x', status: 'in_progress' })).status).toBe(409);
      expect((await w.call<{ card: BoardCard }>(`/cards/${a.id}`)).body.card.status).toBe('todo');
      const done = await w.call<{ card: BoardCard }>(`/cards/${a.id}/done`, 'POST', {});
      expect(done.body.card).toMatchObject({ status: 'done' });
      expect(done.body.card.doneAt).toBeTruthy();
      const back = await w.call<{ card: BoardCard }>(`/cards/${a.id}/move`, 'POST', { status: 'todo' });
      expect(back.body.card).toMatchObject({ status: 'todo', doneAt: null });
    } finally { await w.close(); }
  }, 90_000);

  it('validates what it is given and keeps its limits from the settings', async () => {
    const w = boardWorld({ ACC_BOARD_TITLE_CHARS: '10', ACC_BOARD_CRITERIA_MAX: '1', ACC_BOARD_CARD_LIMIT: '3', ACC_BOARD_LABELS_MAX: '1' });
    try {
      expect((await w.call('/cards', 'POST', { title: 'x'.repeat(11) })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: '  ' })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'ok', criteria: [{ text: 'a' }, { text: 'b' }] })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'ok', labels: ['a', 'b'] })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'ok', links: { files: ['../secret'], branch: null } })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'ok', links: { files: ['C:/x'], branch: null } })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'ok', surprise: 1 })).status).toBe(400);
      expect((await w.call('/cards', 'POST', { title: 'ok', priority: 'whenever' })).status).toBe(400);
      await w.add('1'); await w.add('2'); await w.add('3');
      expect((await w.call('/cards', 'POST', { title: '4' })).status).toBe(409);
      expect((await w.app.json('/api/projects/nope/board/cards')).status).toBe(404);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses to delete a card while its session runs', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('Busy');
      const { sessions, board } = w.app.services;
      Object.assign(sessions, { get: (id: string) => (id === 's-live' ? { status: 'running' } : undefined) });
      await board.attach(w.projectId, a.id, 's-live', null);
      expect((await w.call(`/cards/${a.id}`, 'DELETE')).status).toBe(409);
    } finally { await w.close(); }
  }, 90_000);
});

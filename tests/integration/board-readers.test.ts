import { describe, expect, it } from 'vitest';
import type { HomeResponse, InboxResponse } from '../../contracts/api.ts';
import { boardWorld } from '../support/board.ts';

describe('every reader of open cards sees what the board holds (AC-5)', () => {
  it('gives the same open count to the reader, the project record, home and the inbox, with unchanged inbox ids', async () => {
    const w = boardWorld();
    try {
      const a = await w.add('Open one');
      const b = await w.add('Review me');
      await w.add('Open two');
      await w.call(`/cards/${b.id}/move`, 'POST', { status: 'in_review' });
      await w.call(`/cards/${a.id}/done`, 'POST', {});
      const { board } = w.app.services;
      expect(await board.reader.openCount(w.projectId)).toBe(2);
      expect(await board.reader.openTexts(w.projectId, 10)).toEqual(['Review me', 'Open two'].sort((x, y) => (x === 'Review me' ? -1 : y === 'Review me' ? 1 : 0)));
      expect(w.app.registry.get(w.projectId)!.items.filter((i) => !i.done)).toHaveLength(2);
      const home = (await w.app.json<HomeResponse>('/api/home')).body;
      expect(home.projects.find((p) => p.project.id === w.projectId)!.openItems).toBe(2);
      const inbox = (await w.app.json<InboxResponse>('/api/inbox')).body;
      const item = inbox.items.find((i) => i.kind === 'card')!;
      expect(item).toMatchObject({ id: `card:${w.projectId}:${b.id}`, action: { method: 'POST', path: `/api/projects/${w.projectId}/board/cards/${b.id}/done` } });
      expect((await w.app.json(item.action!.path, { method: 'POST', body: item.action!.body })).status).toBe(200);
      expect((await w.app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.kind === 'card')).toEqual([]);
    } finally { await w.close(); }
  }, 90_000);
});

import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';

describe('a card follows its sessions and leaves done to the person (AC-6)', () => {
  it('maps a session end to review, blocked or to do, and never to done', async () => {
    const data = tempDir('settle-data');
    const folder = tempDir('settle-folder');
    const w = boardWorld({}, data, folder);
    try {
      const item = async (path: string, method: string, body: unknown) => w.app.json<{ project: Project }>(`/api/projects/${w.projectId}/items${path}`, { method, body });
      const view = () => w.app.registry.get(w.projectId)!.items;
      await item('', 'POST', { text: 'Add the National Address upload' });
      await item('', 'POST', { text: 'Check SendGrid in production' });
      const [a, b] = view();
      expect([a.number, a.status, b.number]).toEqual([1, 'todo', 2]);
      const settled = (id: string, status: Parameters<typeof w.app.services.board.settled>[1]) => w.app.services.board.settled(id, status);

      await item(`/${a.id}`, 'PATCH', { session: 's1' });
      expect(view()[0]).toMatchObject({ status: 'in_progress', sessionIds: ['s1'], done: false });
      await settled('s1', 'completed');
      expect(view()[0].status).toBe('in_review');
      await item(`/${a.id}`, 'PATCH', { session: 's2' });
      await settled('s2', 'failed');
      expect(view()[0]).toMatchObject({ status: 'blocked', sessionIds: ['s1', 's2'] });

      await item(`/${a.id}`, 'PATCH', { session: 's3' });
      await settled('s3', 'cancelled');
      expect(view()[0].status).toBe('todo');
      await item(`/${a.id}`, 'PATCH', { session: 's4' });
      await settled('s1', 'completed');
      expect(view()[0].status).toBe('in_progress');
      await settled('s4', 'interrupted');
      expect(view()[0].status).toBe('blocked');
      await item(`/${a.id}`, 'PATCH', { status: 'todo' });
      await settled('s4', 'completed');
      expect(view()[0].status).toBe('todo');

      await item(`/${a.id}`, 'PATCH', { status: 'done' });
      expect(view()[0].done).toBe(true);
      await settled('s2', 'completed');
      expect(view()[0].status).toBe('done');
      await item(`/${a.id}`, 'PATCH', { done: false });
      expect(view()[0].status).toBe('todo');
      const refused = await item(`/${a.id}`, 'PATCH', { status: 'teleporting' });
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.body)).toMatch(/status must be one of/);

      await item(`/${b.id}`, 'DELETE', undefined);
      await item('', 'POST', { text: 'A third' });
      expect(view().map((i) => i.number)).toEqual([1, 3]);
    } finally { await w.close(); }

    const again = boardWorld({}, data, folder);
    try {
      await again.app.services.board.db.open();
      expect(again.app.registry.get(again.projectId)!.items[0]).toMatchObject({ number: 1, sessionIds: ['s1', 's2', 's3', 's4'] });
      expect((await again.app.services.board.runs.runs((await again.app.services.board.cards.byProject(PERSONAL_SCOPE, again.projectId))[0].id)).map((r) => r.outcome)).toEqual(['completed', 'completed', 'cancelled', 'completed']);
    } finally { await again.close(); }
  }, 120_000);
});

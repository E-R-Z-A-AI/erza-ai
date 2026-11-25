import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { DataGuard, dataGuardRoutes } from '../../server/src/features/data-guard/index.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { HttpError } from '../../server/src/shared/http.ts';

const setup = (unattended = false) => {
  const guard = new DataGuard({ on: true, mode: 'block', sinks: ['WebFetch'] }, (f) => f.endsWith('.env'));
  guard.screen('Read', { reads: ['C:/p/.env'] });
  const rows: Partial<AuditNote>[] = [];
  const record = { id: 's1', projectId: 'p1', ...(unattended ? { unattended: true } : {}) } as SessionRecord;
  const app = dataGuardRoutes({ boundary: () => { throw new Error('unused'); }, session: (id) => (id === 's1' ? { record, guard } : undefined), audit: (e) => { rows.push(e); } });
  // As the app does: a refused request answers with its own status.
  app.onError((error, c) => c.json({ error: error.message }, error instanceof HttpError ? (error.status as 404 | 409) : 500));
  return { app, guard, rows };
};
const clear = (app: ReturnType<typeof setup>['app'], label: string, id = 's1') => app.request(`/api/sessions/${id}/data-labels/${label}/clear`, { method: 'POST' });

describe('clearing a data label', () => {
  it('drops one label, audits it with its source, and lets the sink through', async () => {
    const { app, guard, rows } = setup();
    expect(((await (await app.request('/api/sessions/s1/data-labels')).json()) as { labels: unknown[] }).labels).toEqual([{ label: 'private-file', source: 'Read on .env' }]);
    expect((await clear(app, 'private-file')).status).toBe(200);
    expect(guard.screen('WebFetch', {})).toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'person', action: 'data label cleared', sessionId: 's1', detail: 'private-file (Read on .env)' });
  });

  it('refuses an unknown session, label, a label not held, and an unattended run', async () => {
    const { app, rows } = setup();
    expect((await clear(app, 'secret', 'nope')).status).toBe(404);
    expect((await clear(app, 'bogus')).status).toBe(404);
    expect((await clear(app, 'secret')).status).toBe(404);
    const unattended = setup(true);
    expect((await clear(unattended.app, 'private-file')).status).toBe(409);
    expect(unattended.guard.labels()).toEqual(['private-file']);
    expect(rows).toHaveLength(0);
  });
});

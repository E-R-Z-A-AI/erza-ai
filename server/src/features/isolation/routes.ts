import { Hono } from 'hono';
import { isActiveSession, type IsolationActionResponse, type IsolationResponse, type OrphansResponse, type SessionRecord } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { Isolation, KnownProject } from './isolation.ts';

export interface IsolationRouteDeps {
  isolation: Isolation;
  // Supplied by the composition root, so this feature does not reach into sessions or projects.
  session: (id: string) => SessionRecord | undefined;
  projects: () => KnownProject[];
  // Another session (a handoff) still running in this folder.
  busy: (root: string) => boolean;
}

export function isolationRoutes({ isolation, session, projects, busy }: IsolationRouteDeps): Hono {
  const app = new Hono();
  const known = (id: string) => session(id) !== undefined;
  const settled = (id: string): SessionRecord => {
    const record = session(id);
    if (!record) throw new HttpError('No such session.', 404);
    if (isActiveSession(record.status)) throw new HttpError('This session is still running; act on its copy once it has finished.', 409);
    if (busy(record.root)) throw new HttpError('A session it was handed off to is still running in this copy; act on it once that one has finished.', 409);
    return record;
  };

  app.get('/api/isolation/sessions/:sid', async (c) => {
    const record = session(c.req.param('sid'));
    return c.json(await isolation.view(c.req.param('sid'), !!record && !isActiveSession(record.status)) satisfies IsolationResponse);
  });

  app.post('/api/isolation/sessions/:sid/merge', async (c) => { const sid = c.req.param('sid'); return c.json(await isolation.exclusive(sid, () => isolation.merge(sid, settled(sid).title)) satisfies IsolationActionResponse); });
  app.post('/api/isolation/sessions/:sid/keep', async (c) => { const sid = c.req.param('sid'); return c.json(await isolation.exclusive(sid, () => isolation.keep(sid, settled(sid).title)) satisfies IsolationActionResponse); });
  app.post('/api/isolation/sessions/:sid/discard', async (c) => {
    const sid = c.req.param('sid');
    settled(sid);
    if ((await readBody(c)).confirm !== true) throw new HttpError('Discarding deletes the branch and its changes; confirm it first.');
    return c.json(await isolation.exclusive(sid, () => { settled(sid); return isolation.discard(sid); }) satisfies IsolationActionResponse);
  });

  app.get('/api/isolation/orphans', async (c) => c.json({ orphans: await isolation.orphans(projects(), known) } satisfies OrphansResponse));
  app.post('/api/isolation/orphans/remove', async (c) => c.json({ message: await isolation.removeOrphan((await readBody(c)).path, projects(), known) }));

  return app;
}

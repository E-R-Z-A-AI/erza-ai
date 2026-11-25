import { Hono } from 'hono';
import type { CardStartPlan, ReadyPlan } from '../../../../contracts/board.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { CardStarts } from './start.ts';

export function startRoutes({ starts, config, known, note }: { starts: CardStarts; config: { boardCommentChars: number }; known: (projectId: string) => void; note: (projectId: string, action: string, detail: string, outcome: string) => void }): Hono {
  const app = new Hono();

  app.post('/api/projects/:id/board/cards/:cid/start-plan', async (c) => {
    const { id, cid } = c.req.param();
    known(id);
    const body = await readBody(c);
    const asked = body.override as { reason?: unknown } | undefined;
    const reason = typeof asked?.reason === 'string' ? asked.reason.trim() : '';
    if (asked !== undefined && !reason) throw new HttpError('Say why you are starting it anyway.');
    if (reason.length > config.boardCommentChars) throw new HttpError(`A reason holds at most ${config.boardCommentChars} characters.`);
    return c.json(await starts.plan(id, cid, body.anyway === true, (detail) => note(id, 'card started anyway', detail, 'started'), reason || undefined, typeof (body.agent as { profileId?: unknown } | undefined)?.profileId === 'string' ? { profileId: (body.agent as { profileId: string }).profileId, model: typeof (body.agent as { model?: unknown }).model === 'string' ? (body.agent as { model: string }).model : null } : undefined) satisfies CardStartPlan);
  });

  app.get('/api/projects/:id/board/start-ready', async (c) => {
    known(c.req.param('id'));
    return c.json(await starts.ready(c.req.param('id'), c.req.query('preview') === '1') satisfies ReadyPlan);
  });

  return app;
}

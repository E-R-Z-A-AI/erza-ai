import { Hono } from 'hono';
import type { BoardCard } from '../../../../contracts/board.ts';
import type { ScopeApproved, ScopeRequestResponse } from '../../../../contracts/scope-approval.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import { viaSuffix } from '../../shared/via.ts';
import type { ScopeApprovals } from './service.ts';

export function scopeApprovalRoutes({ approvals, config, known, card }: { approvals: ScopeApprovals; config: Config; known: (projectId: string) => void; card: (projectId: string, cardId: string) => Promise<BoardCard | null> }): Hono {
  const app = new Hono();
  const base = '/api/projects/:id/board/cards/:cid/scope-request';

  app.get(base, async (c) => {
    known(c.req.param('id'));
    const found = await card(c.req.param('id'), c.req.param('cid'));
    if (!found) throw new HttpError('No such card in this project.', 404);
    return c.json({ request: await approvals.request(c.req.param('id'), found) } satisfies ScopeRequestResponse);
  });

  app.post(`${base}/approve`, async (c) => {
    if (!byPersonHere(c, config)) throw new HttpError('A scope widening is approved only on this computer, from the ERZA page, after its change is shown.', 403);
    known(c.req.param('id'));
    const { paths } = await readBody(c);
    if (paths !== undefined && (!Array.isArray(paths) || paths.length > config.scopePathsMax || paths.some((p) => typeof p !== 'string'))) throw new HttpError(`paths must be a list of at most ${config.scopePathsMax} paths from the request.`);
    return c.json(await approvals.approve(c.req.param('id'), c.req.param('cid'), paths as string[] | undefined, viaSuffix(c)) satisfies ScopeApproved);
  });

  app.post(`${base}/decline`, async (c) => {
    known(c.req.param('id'));
    const { reason } = await readBody(c);
    if (reason !== undefined && typeof reason !== 'string') throw new HttpError('reason must be text.');
    await approvals.decline(c.req.param('id'), c.req.param('cid'), reason ?? '');
    return c.json({ declined: true });
  });

  return app;
}

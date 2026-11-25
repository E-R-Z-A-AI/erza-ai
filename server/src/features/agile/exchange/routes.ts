import { Hono } from 'hono';
import type { ImportConfirm, ImportPreview, MappingsResponse, PushRequest, PushResult } from '../../../../../contracts/exchange.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import { formatOf, readUpload } from './body.ts';
import type { ConnectorPush } from './push.ts';
import type { ExchangeService } from './service.ts';

export interface ExchangeRouteDeps { exchange: ExchangeService; push: ConnectorPush; known: (projectId: string) => void; maxBytes: number }

const SAFE = /[^A-Za-z0-9_-]/g;

export function exchangeRoutes({ exchange, push, known, maxBytes }: ExchangeRouteDeps): Hono {
  const app = new Hono();
  const base = '/api/projects/:id/work';
  const project = (c: { req: { param(k: string): string } }) => { const id = c.req.param('id'); known(id); return id; };

  app.post(`${base}/import/preview`, async (c) => {
    const id = project(c);
    return c.json(await exchange.preview(id, await readUpload(c, maxBytes)) satisfies ImportPreview);
  });

  app.post(`${base}/import/confirm`, async (c) => {
    const id = project(c);
    const body = await readBody(c);
    if (typeof body.previewId !== 'string' || !body.previewId) throw new HttpError('previewId is required.');
    const update = body.update === undefined ? [] : Array.isArray(body.update) && body.update.every((x) => typeof x === 'string') ? (body.update as string[]) : null;
    if (update === null) throw new HttpError('update must be a list of external ids.');
    return c.json(await exchange.confirm(id, body.previewId, update) satisfies ImportConfirm);
  });

  app.get(`${base}/export`, async (c) => {
    const id = project(c);
    const out = await exchange.export(id, formatOf(c.req.query('format') ?? 'csv'), c.req.query('comments') === '1');
    return new Response(out.body, { headers: {
      'content-type': out.contentType, 'content-disposition': `attachment; filename="work-${id.replace(SAFE, '').slice(0, 24)}.${out.extension}"`,
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } });
  });

  app.get(`${base}/mappings`, async (c) => c.json(await exchange.mappings(project(c)) satisfies MappingsResponse));
  app.put(`${base}/mappings`, async (c) => {
    const id = project(c);
    return c.json({ mapping: await exchange.saveMapping(id, (await readBody(c)).mapping) });
  });

  app.post(`${base}/export/push`, async (c) => {
    const id = project(c);
    return c.json(push.request(id, await readBody(c)) satisfies PushRequest, 202);
  });
  app.post(`${base}/export/push/:pid`, async (c) => {
    const id = project(c);
    const body = await readBody(c);
    if (typeof body.approve !== 'boolean') throw new HttpError('approve must be true or false.');
    return c.json(await push.answer(id, c.req.param('pid'), body.approve) satisfies PushResult);
  });
  return app;
}

import { Hono } from 'hono';
import type { UsageUnusedResponse } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { UsageCounter } from './counter.ts';

export function usageCounterRoutes({ counter }: { counter: UsageCounter }): Hono {
  const app = new Hono();
  app.post('/api/usage/view', async (c) => {
    const { view } = await readBody(c);
    if (typeof view !== 'string' || !counter.view(view)) throw new HttpError('Name a screen.');
    return c.json({ ok: true });
  });
  app.get('/api/usage/unused', (c) => {
    const days = c.req.query('days');
    return c.json(counter.unused(days ? Math.max(1, Math.trunc(Number(days)) || 1) : undefined) satisfies UsageUnusedResponse);
  });
  return app;
}

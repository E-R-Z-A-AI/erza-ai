import { Hono } from 'hono';
import type { PlanResponse } from '../../../../contracts/api.ts';
import { readBody } from '../../shared/http.ts';
import type { PlanRuns } from './runs.ts';

export function planRoutes(runs: PlanRuns): Hono {
  const app = new Hono();
  app.post('/api/projects/:id/plans', async (c) => c.json({ plan: await runs.propose(c.req.param('id'), (await readBody(c)).prompt) } satisfies PlanResponse, 201));
  app.get('/api/plans/:pid', (c) => c.json(runs.view(c.req.param('pid')) satisfies PlanResponse));
  app.post('/api/plans/:pid/approve', (c) => c.json({ plan: runs.approve(c.req.param('pid')) } satisfies PlanResponse));
  app.post('/api/plans/:pid/cancel', (c) => c.json({ plan: runs.cancel(c.req.param('pid')) } satisfies PlanResponse));
  app.post('/api/plans/:pid/reject', (c) => c.json({ plan: runs.reject(c.req.param('pid')) } satisfies PlanResponse));
  return app;
}

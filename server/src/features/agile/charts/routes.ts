import { Hono } from 'hono';
import { HttpError } from '../../../shared/http.ts';
import type { ChartsService } from './service.ts';

export interface ChartRouteDeps { charts: ChartsService; known: (projectId: string) => void; maxPeriods: number }

export function chartRoutes({ charts, known, maxPeriods }: ChartRouteDeps): Hono {
  const app = new Hono();
  app.get('/api/projects/:id/work/iterations/:iid/progress', async (c) => {
    known(c.req.param('id'));
    return c.json(await charts.progress(c.req.param('id'), c.req.param('iid')));
  });
  app.get('/api/projects/:id/work/reports', async (c) => {
    known(c.req.param('id'));
    const raw = c.req.query('periods');
    const periods = raw === undefined ? undefined : Number.parseInt(raw, 10);
    if (periods !== undefined && !(periods >= 1 && periods <= maxPeriods)) throw new HttpError(`periods must be a whole number from 1 to ${maxPeriods}.`);
    return c.json(await charts.reports(c.req.param('id'), periods));
  });
  return app;
}

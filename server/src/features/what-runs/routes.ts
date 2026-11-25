import { Hono } from 'hono';
import { HttpError, readBody } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { LaunchReview } from './review.ts';

export function runsRoutes({ registry, review }: { registry: ProjectRegistry; review: LaunchReview }): Hono {
  const app = new Hono();
  app.get('/api/projects/:id/runs', (c) => c.json(review.state(registry.require(c.req.param('id')))));
  app.post('/api/projects/:id/runs/accept', (c) => c.json(review.accept(registry.require(c.req.param('id')).id)));
  app.put('/api/projects/:id/runs/study', async (c) => {
    const on = (await readBody(c)).on;
    if (typeof on !== 'boolean') throw new HttpError('on must be true or false.');
    return c.json(review.setStudy(registry.require(c.req.param('id')).id, on));
  });
  return app;
}

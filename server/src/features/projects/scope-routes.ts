import { Hono } from 'hono';
import type { ProjectScope } from '../../../../contracts/api.ts';

export function scopeRoutes({ view, known }: { view: (projectId: string) => Promise<ProjectScope>; known: (projectId: string) => void }): Hono {
  const app = new Hono();
  app.get('/api/projects/:id/scope', async (c) => { known(c.req.param('id')); return c.json(await view(c.req.param('id'))); });
  return app;
}

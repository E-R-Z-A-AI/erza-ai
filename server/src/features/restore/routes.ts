import { Hono } from 'hono';
import type { RestoreActionResponse, RestoreChangesResponse, RestorePointsResponse, RestoreRequest } from '../../../../contracts/api.ts';
import { readBody } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { RestorePoints } from './restore-points.ts';

export interface RestoreRouteDeps { registry: ProjectRegistry; restore: RestorePoints }

export function restoreRoutes({ registry, restore }: RestoreRouteDeps): Hono {
  const app = new Hono();

  app.get('/api/projects/:id/restore-points', async (c) => c.json(await restore.list(registry.require(c.req.param('id'))) satisfies RestorePointsResponse));
  app.get('/api/projects/:id/restore-points/:point', async (c) => c.json(await restore.changes(registry.require(c.req.param('id')), c.req.param('point')) satisfies RestoreChangesResponse));
  app.post('/api/projects/:id/restore-points/:point/restore', async (c) => {
    const project = registry.require(c.req.param('id'));
    const body = (await readBody(c)) as Partial<RestoreRequest>;
    return c.json(await restore.restore(project, c.req.param('point'), body) satisfies RestoreActionResponse);
  });

  return app;
}

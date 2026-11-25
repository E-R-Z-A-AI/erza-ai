import { Hono } from 'hono';
import { HttpError } from '../../shared/http.ts';
import { detectHarness } from '../harness/index.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { buildOverview, type OverviewDeps } from './overview.ts';

export function overviewRoutes(deps: OverviewDeps & { registry: ProjectRegistry }): Hono {
  const app = new Hono();

  app.get('/api/projects/:id/overview', async (c) => c.json(await buildOverview(deps, deps.registry.require(c.req.param('id')))));

  // Loads (or reloads) the harness report and answers with the new overview. Runs doctor; never builds or tests.
  app.post('/api/projects/:id/report', async (c) => {
    const p = deps.registry.require(c.req.param('id'));
    if (detectHarness(p.path).layout === 'none') throw new HttpError('This folder has no Agent Harness Kit installed, so there is no report to load.', 409);
    await deps.operations.start(p.id, p.path, 'report').done;
    return c.json(await buildOverview(deps, p));
  });

  return app;
}

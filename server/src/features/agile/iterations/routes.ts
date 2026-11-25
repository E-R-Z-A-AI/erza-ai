import { Hono, type Context } from 'hono';
import type { CarryOver, CarryProposal, Iteration, IterationPlan, IterationsResponse } from '../../../../../contracts/iterations.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { IterationService } from './service.ts';

export interface IterationRouteDeps { iterations: IterationService; known: (projectId: string) => void }

export function iterationRoutes({ iterations, known }: IterationRouteDeps): Hono {
  const app = new Hono();
  const project = (c: Context): string => {
    const id = c.req.param('id') ?? '';
    known(id);
    if (!iterations.enabled(id)) throw new HttpError('Iterations are off for this project.', 404);
    return id;
  };
  const base = '/api/projects/:id/work/iterations';

  app.get(base, async (c) => c.json({ iterations: await iterations.list(project(c)) } satisfies IterationsResponse));
  app.post(base, async (c) => c.json({ iteration: await iterations.create(project(c), await readBody(c)) satisfies Iteration }, 201));
  app.patch(`${base}/:iid`, async (c) => c.json({ iteration: await iterations.patch(project(c), c.req.param('iid'), await readBody(c)) }));
  app.get(`${base}/:iid/plan`, async (c) => c.json(await iterations.plan(project(c), c.req.param('iid')) satisfies IterationPlan));
  app.get(`${base}/:iid/carry-over`, async (c) => c.json(await iterations.carryProposal(project(c), c.req.param('iid')) satisfies CarryProposal));
  app.post(`${base}/:iid/commit`, async (c) => c.json({ iteration: await iterations.commit(project(c), c.req.param('iid'), (await readBody(c)).confirmOver === true) }));
  app.post(`${base}/:iid/close`, async (c) => {
    const body = await readBody(c);
    return c.json({ iteration: await iterations.close(project(c), c.req.param('iid'), body.carryOver as CarryOver | undefined) });
  });
  return app;
}

import { Hono } from 'hono';
import type { EpicProposal, EpicResponse, EpicsResponse, ReviewQueue } from '../../../../contracts/agile.ts';
import type { AgileSettings } from '../../../../contracts/iterations.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { BoardReader } from '../board/index.ts';
import { rollup } from './rollup.ts';
import type { Capacity } from './capacity.ts';
import type { SpecFiles } from './spec-file.ts';

export interface AgileRouteDeps { reader: BoardReader; specs: SpecFiles; capacity: Capacity; settings: (projectId: string) => AgileSettings; known: (projectId: string) => void }

export function agileRoutes({ reader, specs, capacity, settings, known }: AgileRouteDeps): Hono {
  const app = new Hono();
  const read = async (projectId: string, epicId: string) => {
    const inputs = await reader.rollupInputs(projectId, epicId);
    if (!inputs) throw new HttpError('No such epic in this project.', 404);
    const spec = inputs.epic.links.spec;
    return { inputs, rollup: rollup(inputs, Date.now(), spec ? specs.title(projectId, spec) : null) };
  };

  app.get('/api/projects/:id/work/epics', async (c) => {
    const projectId = c.req.param('id');
    known(projectId);
    const epics = await Promise.all((await reader.epicIds(projectId)).map(async (id) => (await read(projectId, id)).rollup));
    return c.json({ epics } satisfies EpicsResponse);
  });

  app.get('/api/projects/:id/work/epics/:eid', async (c) => {
    known(c.req.param('id'));
    const { inputs, rollup: r } = await read(c.req.param('id'), c.req.param('eid'));
    return c.json({ epic: inputs.epic, rollup: r, children: inputs.children } satisfies EpicResponse);
  });

  app.get('/api/projects/:id/work/review-queue', async (c) => {
    known(c.req.param('id'));
    return c.json(await capacity.queue(c.req.param('id')) satisfies ReviewQueue);
  });

  app.get('/api/projects/:id/work/settings', (c) => {
    known(c.req.param('id'));
    return c.json(settings(c.req.param('id')) satisfies AgileSettings);
  });

  app.post('/api/projects/:id/work/epics/from-spec', async (c) => {
    known(c.req.param('id'));
    return c.json(specs.propose(c.req.param('id'), (await readBody(c)).path as string) satisfies EpicProposal);
  });

  return app;
}

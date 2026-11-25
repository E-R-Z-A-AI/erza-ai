import { Hono } from 'hono';
import type { SampleState } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { SampleWorkspace } from './service.ts';

export function sampleRoutes(sample: SampleWorkspace): Hono {
  const app = new Hono();
  app.get('/api/sample', (c) => c.json(sample.state() satisfies SampleState));
  app.post('/api/sample', async (c) => c.json(await sample.add() satisfies SampleState, 201));
  app.put('/api/sample/totals', async (c) => {
    const { countInTotals } = await readBody(c);
    if (typeof countInTotals !== 'boolean') throw new HttpError('countInTotals must be true or false.');
    return c.json(sample.setCounted(countInTotals) satisfies SampleState);
  });
  app.delete('/api/sample', async (c) => c.json(await sample.remove() satisfies SampleState));
  return app;
}

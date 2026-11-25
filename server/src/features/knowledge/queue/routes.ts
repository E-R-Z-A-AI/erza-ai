import { Hono } from 'hono';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { ProjectRegistry } from '../../projects/index.ts';
import type { IndexQueue } from './service.ts';

export function knowledgeQueueRoutes({ registry, queue }: { registry: ProjectRegistry; queue: IndexQueue }): Hono {
  const app = new Hono();
  app.get('/api/knowledge/queue', (c) => c.json(queue.state()));
  app.post('/api/knowledge/queue', async (c) => {
    const { projectIds } = await readBody(c);
    if (!Array.isArray(projectIds) || projectIds.some((id) => typeof id !== 'string')) throw new HttpError('projectIds must be a list of project ids.');
    const queued = (projectIds as string[]).map((id) => registry.require(id)).filter((p) => queue.enqueue(p)).length;
    return c.json({ queued, ...queue.state() });
  });
  return app;
}

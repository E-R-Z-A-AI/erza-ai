import { Hono } from 'hono';
import { HttpError } from '../../../shared/http.ts';
import type { SessionActivity } from '../../artifacts/index.ts';
import type { ProjectRegistry } from '../../projects/index.ts';
import type { KnowledgeEverything } from './service.ts';

export function knowledgeEverythingRoutes({ registry, everything, sessionActivity }: { registry: ProjectRegistry; everything: KnowledgeEverything; sessionActivity: (projectId: string) => SessionActivity[] }): Hono {
  const app = new Hono();
  app.get('/api/knowledge/everything', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (!q) throw new HttpError('Type something to search for.');
    return c.json(await everything.search(registry.projects(), q, sessionActivity));
  });
  return app;
}

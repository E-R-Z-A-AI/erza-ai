import { Hono } from 'hono';
import type { ProjectCardResponse } from '../../../../../contracts/api.ts';
import type { ProjectRegistry } from '../../projects/index.ts';
import type { ProjectCards } from './service.ts';

export function knowledgeCardRoutes({ registry, cards }: { registry: ProjectRegistry; cards: ProjectCards }): Hono {
  const app = new Hono();
  app.get('/api/projects/:id/card', async (c) => c.json({ card: await cards.card(registry.require(c.req.param('id'))) } satisfies ProjectCardResponse));
  return app;
}

import { Hono } from 'hono';
import type { ImprovementResponse } from '../../../../contracts/improvement.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import type { ImprovementService } from './service.ts';

export function improvementRoutes(service: ImprovementService, config: Config): Hono {
  const app = new Hono();
  app.get('/api/improvement', async (c) => c.json({ proposals: await service.list(), approveHere: byPersonHere(c, config) } satisfies ImprovementResponse));
  // A change to how an agent behaves is approved one at a time, from the page on this computer: never a phone, a channel or a token.
  app.post('/api/improvement/:id/approve', async (c) => {
    if (!byPersonHere(c, config)) throw new HttpError('A behaviour change is approved only on this computer, from its before and after in the ERZA page.', 403);
    return c.json({ proposal: await service.approve(c.req.param('id')) });
  });
  app.post('/api/improvement/:id/reject', async (c) => c.json({ proposal: await service.reject(c.req.param('id')) }));
  return app;
}

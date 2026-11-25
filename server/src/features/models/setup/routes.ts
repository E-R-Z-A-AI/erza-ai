import { Hono } from 'hono';
import type { Config } from '../../../shared/config.ts';
import type { ModelFamily } from '../families.ts';
import type { ModelServices } from '../services.ts';
import { setupFor } from './gather.ts';

const flag = (v: string | undefined) => (v === undefined ? undefined : v === '1' || v === 'true');

export function setupRoutes({ config, models, families }: { config: Config; models: ModelServices; families: ModelFamily[] }): Hono {
  const app = new Hono();
  app.get('/api/models/setup', async (c) => {
    const where = c.req.query('where');
    return c.json(await setupFor({ config, models, families, where: where === 'local' || where === 'cloud' ? where : undefined, arabic: flag(c.req.query('arabic')) }));
  });
  return app;
}

import { Hono } from 'hono';
import type { ProjectValuesResponse } from '../../../../contracts/api.ts';

export const projectValuesAccess = { 'GET /api/settings-project-values': { action: 'settings.read' } } as const;

export function projectValuesRoutes({ read }: { read: () => Promise<ProjectValuesResponse['values']> }): Hono {
  const app = new Hono();
  app.get('/api/settings-project-values', async (c) => c.json({ values: await read() } satisfies ProjectValuesResponse));
  return app;
}

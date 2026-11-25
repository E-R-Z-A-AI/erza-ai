import { Hono } from 'hono';
import type { WorkspaceResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { Workspaces } from './workspaces.ts';

export function workspaceRoutes({ config, workspaces }: { config: Config; workspaces: Workspaces }): Hono {
  const app = new Hono();
  app.get('/api/workspace', (c) => c.json({ workspace: workspaces.current(), projectsHome: workspaces.projectsHome(config.projectsHome) } satisfies WorkspaceResponse));
  return app;
}

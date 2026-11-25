import { Hono } from 'hono';
import type { TeamResponse, TeamTask, TeamTaskResult } from '../../../../contracts/api.ts';
import { readBody } from '../../shared/http.ts';
import type { TeamRuns } from './runs.ts';

// The delegation tools ERZA's built-in MCP server calls for a lead, and the team view for the person.
export function teamRoutes(runs: TeamRuns): Hono {
  const app = new Hono();
  const tool = '/api/projects/:id/tools/team';

  app.post(`${tool}/delegate`, async (c) => c.json(await runs.delegate(c.req.param('id'), await readBody(c)) satisfies TeamTask, 201));
  app.post(`${tool}/status`, async (c) => c.json(runs.status(c.req.param('id'), await readBody(c)) satisfies TeamTask));
  app.post(`${tool}/result`, async (c) => c.json(await runs.result(c.req.param('id'), await readBody(c)) satisfies TeamTaskResult));
  app.post(`${tool}/list`, async (c) => c.json(runs.list(c.req.param('id'), await readBody(c)) satisfies TeamResponse));
  app.post(`${tool}/ask`, async (c) => c.json(await runs.ask(c.req.param('id'), await readBody(c)) satisfies TeamTaskResult));
  app.post(`${tool}/cancel`, async (c) => c.json(runs.cancel(c.req.param('id'), await readBody(c)) satisfies TeamTask));
  app.get('/api/sessions/:sid/team', (c) => c.json(runs.view(c.req.param('sid')) satisfies TeamResponse));

  return app;
}

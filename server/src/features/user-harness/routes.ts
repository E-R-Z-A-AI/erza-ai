import { Hono } from 'hono';
import type { UserHarnessStatus } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { UserHarness } from './service.ts';

export interface UserHarnessDeps {
  harness: UserHarness;
  // The personal-space tool itself, with the same space and project checks its own route applies.
  tool: (name: ReadTool, spaceId: string, body: Record<string, unknown>) => Promise<unknown>;
  personalId: () => string | null;
}

// A session outside ERZA gets the read-only tools only; the hand-off is never one of them.
const READ = ['projects', 'conversations', 'knowledge-search', 'everything'] as const;
type ReadTool = typeof READ[number];
const isRead = (tool: string): tool is ReadTool => (READ as readonly string[]).includes(tool);

export function userHarnessRoutes({ harness, tool: call, personalId }: UserHarnessDeps): Hono {
  const app = new Hono();

  app.get('/api/user-harness', (c) => c.json(harness.status() satisfies UserHarnessStatus));
  app.post('/api/user-harness/enable', async (c) => c.json(await harness.enable() satisfies UserHarnessStatus));
  app.post('/api/user-harness/per-project', async (c) => c.json(await harness.perProject() satisfies UserHarnessStatus));
  app.post('/api/user-harness/disable', async (c) => c.json(await harness.disable() satisfies UserHarnessStatus));

  // What the user-level MCP server calls: the personal-space tools, without a project id and without writes.
  app.post('/api/user-tools/:tool', async (c) => {
    const tool = c.req.param('tool');
    if (!isRead(tool)) throw new HttpError('That tool is not offered outside ERZA sessions.', 403);
    const id = personalId();
    if (!id) throw new HttpError('ERZA has no personal space yet. Open ERZA once and try again.', 409);
    return c.json(await call(tool, id, await readBody(c)) as object);
  });

  return app;
}

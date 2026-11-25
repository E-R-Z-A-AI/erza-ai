import { Hono } from 'hono';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { GrantStore } from '../engine/grant-store.ts';
import type { KitStore } from './kit-store.ts';

export interface AgentRouteDeps { kits: KitStore; grants: Pick<GrantStore, 'list' | 'revoke'>; workflowExists: (id: string) => Promise<unknown> }

// Reusable tool kits, and the approvals a person chose to remember for a workflow, which they can take back.
export function agentRoutes({ kits, grants, workflowExists }: AgentRouteDeps): Hono {
  const app = new Hono();

  app.get('/api/agent-kits', async (c) => c.json({ kits: await kits.list() }));
  app.post('/api/agent-kits', async (c) => { const b = await readBody(c); return c.json({ kit: await kits.create(b.name, b.tools) }, 201); });
  app.get('/api/agent-kits/:kid', async (c) => {
    const kit = await kits.get(c.req.param('kid'));
    if (!kit) throw new HttpError('No such tool kit.', 404);
    return c.json({ kit });
  });
  app.put('/api/agent-kits/:kid', async (c) => { const b = await readBody(c); return c.json({ kit: await kits.update(c.req.param('kid'), { name: b.name, tools: b.tools }) }); });
  app.delete('/api/agent-kits/:kid', async (c) => { await kits.remove(c.req.param('kid')); return c.json({ removed: true }); });

  app.get('/api/workflows/:wid/approval-grants', async (c) => {
    await workflowExists(c.req.param('wid'));
    return c.json({ grants: await grants.list(c.req.param('wid')) });
  });
  app.delete('/api/workflows/:wid/approval-grants/:gid', async (c) => {
    await workflowExists(c.req.param('wid'));
    if (!(await grants.revoke(c.req.param('wid'), c.req.param('gid')))) throw new HttpError('No such remembered approval.', 404);
    return c.json({ revoked: true });
  });

  return app;
}

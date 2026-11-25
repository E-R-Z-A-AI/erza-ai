import { Hono } from 'hono';
import type { McpConnectionResponse, McpConnectionsResponse, ProjectMcpResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { ProjectRecord, ProjectRegistry } from '../projects/index.ts';
import type { McpCatalog } from './catalog.ts';
import type { McpConnections } from './connections.ts';
import { SIGN_IN_CALLBACK, type McpSignIn } from './oauth.ts';

export async function projectMcp(connections: McpConnections, project: ProjectRecord): Promise<ProjectMcpResponse> {
  const all = (await connections.list()).connections;
  const found = project.enabledMcp.map((id) => all.find((c) => c.id === id));
  const tools = Object.fromEntries(found.flatMap((c) => (c ? [[c.id, connections.tools(project.id, c.id)]] : [])));
  return { connections: found.filter((c) => c !== undefined), missing: project.enabledMcp.filter((_, i) => !found[i]), tools };
}

// firstUse: what a project's first session would switch on by itself. It runs before a person's own choice, so that choice is the last word.
export function mcpRoutes({ connections, signIn, catalog, registry, audit = () => {}, firstUse = () => {} }: { connections: McpConnections; signIn?: McpSignIn; catalog: McpCatalog; registry: ProjectRegistry; audit?: Audit; firstUse?: (projectId: string) => void }): Hono {
  const app = new Hono();
  const note = (action: string, detail: string, outcome: string, projectId?: string) => audit({ actor: 'person', area: 'mcp', action, detail, outcome, ...(projectId ? { projectId } : {}) });

  app.get('/api/mcp/catalog', async (c) => {
    const q = c.req.query('q') ?? '';
    if (c.req.query('source') === 'registry') return c.json(await catalog.searchRegistry(q, c.req.query('cursor') || undefined));
    if (c.req.query('source') === 'curated') return c.json(catalog.searchCurated(q, Number.parseInt(c.req.query('cursor') ?? '0', 10) || 0));
    return c.json(catalog.searchLocal(q, Number.parseInt(c.req.query('cursor') ?? '0', 10) || 0));
  });
  app.post('/api/mcp/catalog', async (c) => c.json({ entry: catalog.add(await readBody(c)) }, 201));
  app.delete('/api/mcp/catalog/:id', (c) => { catalog.remove(c.req.param('id')); return c.json({ removed: true }); });

  app.get('/api/mcp/connections', async (c) => c.json({ ...await connections.list(c.req.query('rescan') === '1'), ...(signIn ? { signInRedirect: signIn.redirectUrl } : {}) } satisfies McpConnectionsResponse));
  app.post('/api/mcp/connections', async (c) => {
    const connection = await connections.add(await readBody(c));
    note('connection added', `${connection.name} (${connection.id}), ${connection.transport}`, 'added');
    return c.json({ connection } satisfies McpConnectionResponse, 201);
  });
  app.delete('/api/mcp/connections/:id', (c) => {
    connections.remove(c.req.param('id'));
    note('connection removed', c.req.param('id'), 'removed');
    return c.json({ removed: true });
  });
  app.post('/api/mcp/connections/:id/trust', async (c) => {
    const connection = await connections.trust(c.req.param('id'));
    note('trust granted', `${connection.name} (${connection.id})`, 'trusted', connection.projectId ?? undefined);
    return c.json({ connection } satisfies McpConnectionResponse);
  });
  app.post('/api/mcp/connections/:id/test', async (c) => c.json({ connection: await connections.test(c.req.param('id')) } satisfies McpConnectionResponse));

  if (signIn) {
    // url: the page to open in the browser; null when an existing sign-in was renewed in place.
    app.post('/api/mcp/connections/:id/sign-in', async (c) => {
      const id = c.req.param('id');
      const { name, url } = await connections.remote(id);
      const body = await readBody(c);
      const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
      const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
      let to: string | null;
      try { to = await signIn.start(id, url, clientId ? { clientId, ...(clientSecret ? { clientSecret } : {}) } : undefined); } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(`${name} did not offer a sign-in ERZA can use: ${(e as Error).message}`, 502);
      }
      note('sign-in started', `${name} (${id})`, to ? 'browser' : 'renewed');
      return c.json({ url: to, connection: await connections.get(id) });
    });
    app.delete('/api/mcp/connections/:id/sign-in', async (c) => {
      const id = c.req.param('id');
      await signIn.signOut(id);
      connections.forget(id);
      note('signed out', id, 'removed');
      return c.json({ connection: await connections.get(id) } satisfies McpConnectionResponse);
    });
    // A top-level visit from the service's sign-in page: outside /api, so it carries no token; the state is the check.
    app.get(SIGN_IN_CALLBACK, async (c) => {
      const state = c.req.query('state') ?? '';
      const code = c.req.query('code') ?? '';
      const page = (title: string, text: string, status: 200 | 400 = 200) => c.html(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;background:#08080a;color:#f4f4f6;display:grid;place-items:center;min-height:90vh;margin:0"><main style="max-width:32rem;text-align:center"><h1 style="font-weight:300">${title}</h1><p style="color:#a9a9b5">${text}</p></main>`, status);
      if (c.req.query('error')) return page('Sign-in cancelled', 'The service did not sign ERZA in. You can close this tab and try again from ERZA.', 400);
      if (!state || !code) return page('Sign-in link incomplete', 'This address is missing its sign-in code. Start the sign-in again from ERZA.', 400);
      try {
        const id = await signIn.finish(state, code);
        const connection = await connections.test(id).catch(() => connections.get(id));
        note('signed in', `${connection.name} (${id})`, connection.health.state);
        return page('Signed in', 'ERZA is connected. You can close this tab and go back to ERZA.');
      } catch (e) {
        return page('Sign-in failed', (e instanceof HttpError ? e.message : 'The service refused the sign-in code. Start the sign-in again from ERZA.').replace(/[<>&]/g, ''), 400);
      }
    });
  }

  app.get('/api/projects/:id/mcp', async (c) => c.json(await projectMcp(connections, registry.known(c.req.param('id')))));

  app.put('/api/projects/:id/mcp/:connection', async (c) => {
    const project = registry.known(c.req.param('id'));
    const enabled = (await readBody(c)).enabled;
    if (typeof enabled !== 'boolean') throw new HttpError('enabled must be true or false.');
    const id = c.req.param('connection');
    firstUse(project.id);
    if (enabled) {
      const connection = await connections.get(id);
      if (connection.projectId && connection.projectId !== project.id) throw new HttpError(`${connection.name} is configured for another project and can only be enabled there.`, 409);
      if (connection.needsTrust) throw new HttpError('This server is defined by the repository. Review and trust it before enabling it.', 409);
    }
    const updated = registry.setEnabled(project.id, 'enabledMcp', id, enabled);
    // Enabling approves the tools as last discovered; disabling forgets them, so enabling again approves afresh.
    if (!enabled) connections.policy.unpin(project.id, id);
    const pinned = enabled && connections.approve(project.id, id);
    note(enabled ? 'enabled for project' : 'disabled for project', `${id}${enabled ? (pinned ? ', tool list pinned' : ', tool list not checked') : ''}`, enabled ? 'enabled' : 'disabled', project.id);
    return c.json(await projectMcp(connections, updated));
  });

  app.post('/api/projects/:id/mcp/:connection/approve', async (c) => {
    const project = registry.known(c.req.param('id'));
    const connection = await connections.get(c.req.param('connection'));
    const changes = connections.tools(project.id, connection.id).pin.changes;
    const approved = connections.approve(project.id, connection.id);
    if (!approved) throw new HttpError('Test the connection first: its tools have not been checked yet.', 409);
    const detail = `${connection.name} (${connection.id})${changes.length ? `: ${changes.map((x) => `${x.tool} ${x.change}`).join(', ')}` : ''}`;
    note(approved.again ? 'tools re-approved' : 'tools approved', detail, approved.again ? 're-approved' : 'approved', project.id);
    return c.json(await projectMcp(connections, project));
  });

  app.put('/api/projects/:id/mcp/:connection/tools/:tool', async (c) => {
    const project = registry.known(c.req.param('id'));
    const connection = await connections.get(c.req.param('connection'));
    const { rule } = await readBody(c);
    connections.policy.setRule(project.id, connection.id, c.req.param('tool'), rule);
    note('tool policy set', `${connection.name}: ${c.req.param('tool')}`, String(rule), project.id);
    return c.json(await projectMcp(connections, project));
  });

  return app;
}

import { Hono, type Context } from 'hono';
import type { ActionsResponse } from '../../../../../contracts/workflows.ts';
import { readBody } from '../../../shared/http.ts';
import { CREDENTIAL_KEY, type Credential } from '../../../shared/security.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Scope } from '../../access/index.ts';
import { ALL_MODULES } from '../nodes/index.ts';
import { PRESETS } from '../presets.ts';
import type { WorkflowStore } from '../store.ts';
import { callExposed, exposedActions, type BridgeDeps } from './bridge.ts';
import { listActions, type CatalogueDeps } from './catalogue.ts';
import { parseActionId } from './id.ts';
import type { McpFacts } from './sources/mcp.ts';
import type { ServiceFacts } from './sources/service.ts';

const BY_TYPE = new Map(ALL_MODULES.map((m) => [m.spec.type, m]));

export function catalogueDeps(d: {
  services: { list: ServiceFacts['connections']; definition: ServiceFacts['definition']; problem: ServiceFacts['problem'] };
  workflows: Pick<WorkflowStore, 'list' | 'version'>;
  mcp: McpFacts['connections'];
  max: number;
  warn: (line: string) => void;
}): CatalogueDeps {
  return {
    services: { connections: d.services.list, definition: d.services.definition, problem: d.services.problem },
    workflows: { list: () => d.workflows.list(), definition: async (wid, vid) => (await d.workflows.version(wid, vid)).definition, module: (type) => BY_TYPE.get(type) },
    mcp: { connections: d.mcp }, presets: PRESETS, max: d.max, warn: d.warn,
  };
}

const callerOf = (c: Context) => { const cred = c.get(CREDENTIAL_KEY as never) as Credential | undefined; return cred?.kind === 'session' ? `session:${cred.sessionId}` : cred?.kind ?? 'unknown'; };

// The catalogue for the person, the opt-in switch per action, and the two bridge routes ERZA's MCP tool server calls.
export function actionRoutes(d: BridgeDeps & { store: BridgeDeps['store'] & { expose(id: string, scope: Scope, by: string): Promise<void>; hide(id: string, scope: Scope): Promise<void> } }): Hono {
  const app = new Hono();
  app.get('/api/actions', async (c) => {
    const exposed = new Set(await d.store.list(d.scope).catch(() => []));
    return c.json({ actions: (await listActions(d.catalogue, d.scope)).map((a) => ({ ...a, exposed: exposed.has(a.id) })), exposeEnabled: d.enabled } satisfies ActionsResponse);
  });
  app.put('/api/actions/:id/exposure', async (c) => {
    const id = c.req.param('id');
    const { exposed } = await readBody(c);
    if (typeof exposed !== 'boolean') throw new HttpError('exposed: true or false.');
    if (!parseActionId(id)) throw new HttpError('That is not an action id.');
    if (exposed) {
      if (!d.enabled) throw new HttpError('Offering actions to outside tools is off (ACC_ACTION_EXPOSE_ENABLED).', 409);
      const found = (await listActions(d.catalogue, d.scope)).find((a) => a.id === id);
      if (!found) throw new HttpError('No such action.', 404);
      if (found.risk !== null) throw new HttpError('This action can send, delete or share; nobody would be there to approve it, so it cannot be offered.', 409);
      await d.store.expose(id, d.scope, callerOf(c));
    } else await d.store.hide(id, d.scope);
    d.audit({ actor: 'person', area: 'workflows', action: exposed ? 'action.exposed' : 'action.hidden', detail: `${id} by ${callerOf(c)}`, outcome: 'ran' });
    return c.json({ id, exposed });
  });
  app.post('/api/projects/:id/tools/actions/list', async (c) => c.json({ actions: await exposedActions(d) }));
  app.post('/api/projects/:id/tools/actions/call', async (c) => {
    const b = await readBody(c);
    return c.json({ text: await callExposed(d, { id: b.id, args: b.args, caller: callerOf(c), projectId: c.req.param('id') }) });
  });
  return app;
}

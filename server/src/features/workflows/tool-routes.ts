import { Hono } from 'hono';
import type { WorkflowPreset, WorkflowToolsResponse } from '../../../../contracts/workflows.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { PERSONAL_SCOPE, type SecretVault } from '../access/index.ts';
import type { McpConnections } from '../mcp/index.ts';
import { SECRET_NAME } from './nodes/tool/secret-ref.ts';
import { PRESETS } from './presets.ts';

export interface ToolRouteDeps {
  connections: Pick<McpConnections, 'list'>; servicePresets?: () => WorkflowPreset[];
  serviceConnections?: () => { id: string; service: string; name: string }[]; projectName?: (id: string) => string | null;   secrets: Pick<SecretVault, 'put' | 'has' | 'remove' | 'available'>; valueChars: number;
}

// A service action takes the place of the MCP preset with the same id; the MCP one still opens by id.
const palettePresets = (service: WorkflowPreset[]): WorkflowPreset[] => {
  const by = new Map(service.map((p) => [p.id, p]));
  const legacy = new Set(PRESETS.map((p) => p.id));
  return [...PRESETS.map((p) => by.get(p.id) ?? p), ...service.filter((p) => !legacy.has(p.id))];
};

// What the builder offers for tool steps, and the write-only door to the secrets a step may name.
export function toolRoutes({ connections, servicePresets = () => [], serviceConnections = () => [], projectName = () => null, secrets, valueChars }: ToolRouteDeps): Hono {
  const app = new Hono();
  const name = (raw: string) => { if (!SECRET_NAME.test(raw)) throw new HttpError('A secret name: letters, digits and _, starting with a letter or _.'); return raw; };

  app.get('/api/workflow-tools', async (c) => {
    const { connections: list } = await connections.list();
    const source = (x: { projectId: string | null; origins: string[] }) => (x.projectId ? `the ${projectName(x.projectId) ?? 'removed'} project` : x.origins.join(' and ') || 'ERZA');
    return c.json({
      connections: list.map((x) => ({ id: x.id, name: x.name, source: source(x), tools: x.health.tools })),
      services: serviceConnections().map(({ id, service, name }) => ({ id, service, name })),
      presets: palettePresets(servicePresets()),
    } satisfies WorkflowToolsResponse);
  });

  app.get('/api/workflow-secrets/:name', (c) => c.json({ set: secrets.has(name(c.req.param('name')), PERSONAL_SCOPE) }));
  app.put('/api/workflow-secrets/:name', async (c) => {
    const key = name(c.req.param('name'));
    const { value } = await readBody(c);
    if (typeof value !== 'string' || !value || value.length > valueChars) throw new HttpError(`value: text of 1 to ${valueChars} characters.`);
    if (!(await secrets.available())) throw new HttpError('This computer has no vault to keep the secret in; set ACC_VAULT_PASSPHRASE.', 409);
    await secrets.put(key, value, PERSONAL_SCOPE);
    return c.json({ set: true });
  });
  app.delete('/api/workflow-secrets/:name', (c) => { secrets.remove(name(c.req.param('name')), PERSONAL_SCOPE); return c.json({ set: false }); });

  return app;
}

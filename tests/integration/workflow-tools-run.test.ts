import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE, type Policy } from '../../server/src/features/access/index.ts';
import { buildEnvSchema, undeclaredSecrets } from '../../server/src/features/export/env-schema.ts';
import { checkMcpCall } from '../../server/src/features/executor/index.ts';
import { isProtected, screenRequest } from '../../server/src/features/sessions/index.ts';
import { httpStep } from '../../server/src/features/workflows/engine/http-step.ts';
import { mcpStep } from '../../server/src/features/workflows/engine/mcp-step.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { shipped } from '../../server/src/features/workflows/standalone/shipped.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const SECRET = 'sk-test-9f8e7d6c5b4a39281706';
const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] };
const LANG = celLanguage(2_000);
const str = { type: 'string' };
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });

const definition: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { page: { schema: {}, reducer: 'last' }, note: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'call', type: 'http.request', config: { method: 'GET', url: 'ORIGIN/page', headers: { Authorization: 'Bearer {{secret.API_KEY}}' }, output: 'page' } },
    { id: 'tool', type: 'tool.mcp', config: { connection: 'c1', tool: 'read_note', arguments: { text: 'key={{secret.API_KEY}}' }, output: 'note' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('start', 'call'), edge('call', 'tool'), edge('tool', 'end')],
};

let server: http.Server;
let origin = '';
const dbs: DatabaseProviders[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ youSent: req.headers.authorization })); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { server.close(); await Promise.all(dbs.map((d) => d.close())); });

describe('a secret in a tool or HTTP step', () => {
  it('reaches the server it was meant for, and appears nowhere in the definition, the events, the steps or the output', async () => {
    const def = JSON.parse(JSON.stringify(definition).replace('ORIGIN', origin)) as WorkflowDefinition;
    expect(validateWorkflow(def, LANG).issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(JSON.stringify(def)).not.toContain(SECRET);

    const config = loadConfig({ ACC_DATA_DIR: tempDir('tools-run') });
    const databases = new DatabaseProviders({ dataDir: tempDir('tools-run-db'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    dbs.push(databases);
    const runs = new RunStore({ databases, notify: () => {} });
    const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 200, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 } });
    const lookup = async (name: string) => (name === 'API_KEY' ? SECRET : null);
    const upstream = path.resolve(import.meta.dirname, '../support/mcp-proxy-upstream.mjs');
    const version: WorkflowVersion = { id: `v-${Math.random()}`, workflowId: `w-${Math.random()}`, number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
    const service = new RunService({
      runs, engine, eventPage: 1_000, mayRunAs: (a, r) => r === a.id,
      versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: version.id }), version: async () => version },
      bindings: {
        lang: LANG, gate: async () => null,
        runtime: async () => { throw new Error('unused'); }, model: async () => { throw new Error('unused'); }, card: async () => {},
        http: httpStep({ secret: lookup, policy: async () => OPEN, timeoutMs: 5_000, maxTimeoutMs: 5_000, responseChars: 10_000, fetchFn: fetch }),
        tool: mcpStep({
          connections: { specs: async () => ({ specs: [{ id: 'c1', spec: { name: 'fixture', transport: 'stdio' as const, command: process.execPath, args: [upstream], env: {}, toolRules: { read_note: 'allow' } } }], unchecked: [] }) },
          secret: lookup, policy: async () => OPEN, clientName: 'test', outputChars: 10_000, previewChars: 100, fetchFn: fetch,
          screen: (call) => checkMcpCall(call, { config, rules: { [call.tool]: 'allow' }, guard: { screen: () => null }, danger: (t) => screenRequest('command', t, undefined, process.cwd(), config, { strict: true }), isProtected: (t) => isProtected(t, process.cwd(), config.protectedPaths) }),
        }),
      },
    });

    const id = await service.start({ workflowId: version.workflowId, input: {}, scope: PERSONAL_SCOPE, actor: localOwner() });
    for (let i = 0; i < 600; i++) { const s = await service.state(id, PERSONAL_SCOPE); if (s.status !== 'running' && s.status !== 'pending') break; await new Promise((r) => setTimeout(r, 25)); }
    const state = await service.state(id, PERSONAL_SCOPE);
    expect(state.status, state.failure ?? '').toBe('finished');
    expect((state.values.page as { body: { youSent: string } }).body.youSent).toBe('Bearer [secret API_KEY]');
    expect(state.values.note).toBe('read_note:key=[secret API_KEY]');

    const everything = JSON.stringify([state, await service.events(id, PERSONAL_SCOPE, 0), await runs.steps(id), await runs.get(id)]);
    expect(everything).not.toContain(SECRET);
    await engine.idle();
  }, 60_000);

  it('a failure message that would carry the secret is scrubbed too', async () => {
    const step = httpStep({ secret: async () => SECRET, policy: async () => OPEN, timeoutMs: 1_000, maxTimeoutMs: 1_000, responseChars: 100, fetchFn: fetch });
    const error = await step({ runId: 'r', nodeId: 'n', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: () => {}, method: 'GET', url: { literal: 'http://127.0.0.1:1/{{secret.API_KEY}}' }, headers: {} }).catch((e: Error) => e);
    expect((error as Error).message).not.toContain(SECRET);
  });
});

describe('export of a tool or HTTP step', () => {
  const version = (def: WorkflowDefinition): WorkflowVersion => ({ id: 'v', workflowId: 'w', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: '', publishedBy: '' });
  const only = (config: unknown): WorkflowDefinition => ({ ...definition, nodes: [definition.nodes[0], { id: 'call', type: 'http.request', config }, definition.nodes[3]], edges: [edge('start', 'call'), edge('call', 'end')] });

  it('declares each secret by name, and the host of a literal address', () => {
    const v = version(only({ method: 'GET', url: 'https://api.example.com/x', headers: { Authorization: 'Bearer {{secret.API_KEY}}' }, output: 'page' }));
    const schema = buildEnvSchema(v, new Map());
    expect(schema.secrets.map((s) => s.name)).toEqual(['API_KEY']);
    expect(schema.egressHosts).toEqual(['api.example.com']);
    expect(undeclaredSecrets(v, schema)).toEqual([]);
  });

  it('refuses a secret written in a way the schema cannot declare', () => {
    const v = version(only({ method: 'GET', url: 'https://api.example.com/x', headers: { Authorization: 'Bearer {{secret.my-key}}' }, output: 'page' }));
    expect(undeclaredSecrets(v, buildEnvSchema(v, new Map()))).toEqual(['call']);
  });

  it('ships an HTTP step and a webhook trigger, but never an MCP tool step', () => {
    expect(shipped('http.request')).toBe(true);
    expect(shipped('tool.mcp')).toBe(false);
    expect(shipped('trigger.webhook')).toBe(true);
  });
});

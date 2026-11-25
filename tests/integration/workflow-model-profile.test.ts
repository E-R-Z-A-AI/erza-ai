import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateText } from 'ai';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProfileResponse, AgentProfilesResponse } from '../../contracts/api.ts';
import type { ValidationIssue, WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { languageModel } from '../../server/src/features/workflows/engine/model-provider.ts';
import type { ProviderAdapter } from '../../server/src/features/sessions/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const noop = async () => {};
const runtimes = (): ProviderAdapter[] => [{ ...scriptedProvider('claude', noop), listModels: async () => ({ models: [{ id: 'haiku', label: 'Haiku', description: '' }], problem: null }) }, { ...scriptedProvider('codex', noop), listModels: async () => ({ models: [], problem: null }) }];

const flow = (profileId: string): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ask', type: 'model.call', config: { profileId, prompt: 'hi', output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'next', to: 'end', toPort: 'in' }],
});

const open: TestApp[] = [];
let server: http.Server | null = null;
afterEach(async () => {
  await Promise.all(open.splice(0).map((a) => a.services.databases.close()));
  await new Promise((r) => (server ? server.close(r) : r(null)));
  server = null;
});

async function draft(app: TestApp, def: WorkflowDefinition) {
  const created = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Models' } })).body;
  await app.json(`/api/workflows/${created.workflow.id}/draft`, { method: 'PUT', body: { revision: created.draft.revision, definition: def } });
  return created.workflow.id;
}
const profile = async (app: TestApp) => (await app.json<AgentProfileResponse>('/api/agents/profiles', { method: 'POST', body: { label: 'Own', runtime: 'codex', model: 'm1', baseUrl: 'http://127.0.0.1:9/v1' } })).body.definition!.id;

describe('a model step and its profile', () => {
  it('refuses to publish a profile with no API endpoint and model, saying so', async () => {
    const app = makeApp({}, runtimes());
    open.push(app);
    const id = await draft(app, flow('claude:haiku'));
    const checked = (await app.json<WorkflowResponse>(`/api/workflows/${id}`)).body;
    expect(checked.issues).toEqual([expect.objectContaining({ level: 'error', nodeId: 'ask', message: expect.stringContaining('names no API endpoint and model') })]);
    const published = await app.json<{ error: string }>(`/api/workflows/${id}/publish`, { method: 'POST' });
    expect(published.status).toBe(409);
    expect(published.body.error).toContain('1 error');
  });

  it('publishes a profile that has them, and a warning on the profile does not block it', async () => {
    const app = makeApp({}, runtimes());
    open.push(app);
    const own = await profile(app);
    const id = await draft(app, flow(own));
    expect((await publishOk(app, id)).status).toBe(200);

    app.services.agents.authFailed(own, 'The provider refused the API key (401); check the key on the Models screen.');
    const listed = (await app.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles.find((p) => p.id === own);
    expect(listed).toMatchObject({ available: false, problem: expect.stringContaining('refused the API key') });
    const again = await app.json<{ version: unknown; issues: ValidationIssue[] }>(`/api/workflows/${id}/publish`, { method: 'POST' });
    expect(again.status).toBe(200);
    expect(again.body.issues).toEqual([expect.objectContaining({ level: 'warning', message: expect.stringContaining('refused the API key') })]);
  });

  it('notes a refused key on the profile when a call gets 401 or 403, and clears it when a call goes through', async () => {
    let status = 401;
    server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(status === 200 ? JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: 'm1', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) : '{"error":{"message":"Invalid API key"}}');
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const noted: (string | null)[] = [];
    const deps = {
      profiles: { resolve: (id: string) => ({ id, runtime: 'codex', model: 'm1', launch: { baseUrl: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1`, keyEnv: 'K' } }) },
      env: { K: 'sk-test' }, providerKey: async () => undefined, authFailed: (_id: string, f: string | null) => { noted.push(f); },
    };
    await expect(generateText({ model: await languageModel(deps, 'own'), prompt: 'hi', maxRetries: 0 })).rejects.toThrow();
    expect(noted.at(-1)).toContain('refused the API key (401)');
    status = 200;
    await generateText({ model: await languageModel(deps, 'own'), prompt: 'hi', maxRetries: 0 });
    expect(noted.at(-1)).toBeNull();
  });
});

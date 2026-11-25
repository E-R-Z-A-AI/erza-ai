import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentProfileResponse, Project, SessionResponse } from '../../contracts/api.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { claudeEndpointEnv } from '../../server/src/features/sessions/providers/claude.ts';
import { codexProviderConfig } from '../../server/src/features/sessions/providers/codex-app-server.ts';
import { STORED_KEY_ENV } from '../../server/src/features/sessions/providers/types.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { agentStep } from '../../server/src/features/workflows/engine/agent-step.ts';
import { modelStep } from '../../server/src/features/workflows/engine/model-step.ts';
import type { AgentStepRequest, ModelStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const KEY = 'sk-ant-vault-secret-0123456789abcdef';
const ENV_NAME = 'TEST_PROVIDER_API_KEY';
const ENV_KEY = 'sk-env-secret-0123456789abcdef0123';
const seen: TurnContext[] = [];

// Speaks the OpenAI chat-completions shape and records what it was sent; never the real API.
async function fake(mode: { fail?: boolean } = {}) {
  const calls: { url: string; auth: string | undefined }[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      calls.push({ url: req.url ?? '', auth: req.headers.authorization });
      if (mode.fail) { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: `invalid key ${req.headers.authorization?.slice(7)}` } })); return; }
      const body = JSON.parse(raw || '{}');
      const base = { id: 'c1', created: 1, model: body.model };
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\ndata: [DONE]\n\n`);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { calls, port, origin: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

describe.skipIf(process.platform !== 'win32')('a provider key stored on this PC works for every use', () => {
  let llm: Awaited<ReturnType<typeof fake>>;
  let app: TestApp;
  let providerId: string;
  const toClose: (() => Promise<void>)[] = [];
  afterEach(async () => { delete process.env[ENV_NAME]; await Promise.all(toClose.splice(0).map((c) => c())); });

  async function start(mode: { fail?: boolean } = {}) {
    llm = await fake(mode);
    toClose.push(llm.close);
    const run = async (ctx: TurnContext) => { seen.push(ctx); ctx.emit({ kind: 'log', text: `endpoint said bad key ${ctx.env?.[STORED_KEY_ENV] ?? ''}` }); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); };
    app = makeApp({ ACC_PROVIDER_LOCAL_HOSTS: `127.0.0.1:${llm.port}` }, [scriptedProvider('claude', run), scriptedProvider('codex', run)]);
    const providers = app.services.apiProviders;
    const p = providers.registry.add({ label: 'Anthropic test', protocol: 'anthropic-compatible', baseUrl: llm.origin, key: { kind: 'none' }, notes: '' });
    await providers.vault.put(p.id, KEY);
    providers.registry.setKey(p.id, { kind: 'stored' });
    providerId = p.id;
  }
  beforeEach(() => { seen.length = 0; });

  const profile = async (runtime: string, extra: Record<string, unknown> = {}) =>
    (await app.json<AgentProfileResponse>('/api/agents/profiles', { method: 'POST', body: { label: `P ${runtime}`, runtime, model: 'claude-test', providerId, ...extra } })).body.definition!.id;
  const stepRequest = <T extends object>(over: T) => ({ runId: 'r', nodeId: 'n', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: () => {}, ...over });
  const keyOf = (p: string) => app.services.apiProviders.keyOf(p);

  it('Chat sends the stored key to /v1/chat/completions of an Anthropic provider', async () => {
    await start();
    app.services.models.settings.save('chat', { providerId, model: 'claude-test', enabled: true });
    expect(app.services.models.status('chat').problem).toBeNull();
    expect(await app.services.models.chat()!.complete([{ role: 'user', content: 'ping' }])).toBe('pong');
    expect(llm.calls).toEqual([{ url: '/v1/chat/completions', auth: `Bearer ${KEY}` }]);
    expect((await app.json<{ categories: { category: string; protocols: string[] }[] }>('/api/models')).body.categories.find((c) => c.category === 'chat')!.protocols).toContain('anthropic-compatible');
  });

  it('a model step and an agent.loop turn send it too', async () => {
    await start();
    const id = await profile('claude');
    const deps = { profiles: app.services.agents, env: {}, providerKey: keyOf };
    expect(await modelStep({ ...deps, maxTokens: 16 })(stepRequest({ profileId: id, prompt: 'hi' }) as ModelStepRequest)).toMatchObject({ text: 'pong' });
    const loop = agentStep({ ...deps, mcp: { openTools: async () => ({ tools: [], close: async () => {} }) }, gate: async () => null, screen: () => ({ allow: true, reason: '' }), stop: async () => null, maxTokens: 16, maxTurns: 2, lastTurnPrompt: 'Answer now.', argChars: 100 });
    expect(await loop(stepRequest({ profileId: id, prompt: 'hi', tools: [], workflowId: 'w' }) as AgentStepRequest)).toMatchObject({ text: 'pong' });
    expect(llm.calls).toEqual([{ url: '/v1/chat/completions', auth: `Bearer ${KEY}` }, { url: '/v1/chat/completions', auth: `Bearer ${KEY}` }]);
  });

  it('an agent session gets the key in the child environment only, under the variable the runtime reads', async () => {
    await start();
    const id = await profile('claude');
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Vault key' } })).body.project;
    const sid = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, profileId: id, prompt: 'go' } })).body.session.id;
    await waitFor(async () => app.sessions.get(sid)!.status === 'completed');
    const ctx = seen[0]!;
    expect(ctx.env?.[STORED_KEY_ENV]).toBe(KEY);
    expect(ctx.launch).toMatchObject({ baseUrl: llm.origin, keyEnv: STORED_KEY_ENV });
    expect(claudeEndpointEnv(ctx.launch, { ...process.env, ...ctx.env })).toMatchObject({ ANTHROPIC_BASE_URL: llm.origin, ANTHROPIC_API_KEY: KEY });
    expect(codexProviderConfig(ctx.launch)).toMatchObject({ model_providers: { erza_profile: { env_key: STORED_KEY_ENV } } });
    expect(JSON.stringify(codexProviderConfig(ctx.launch))).not.toContain(KEY);
    expect(JSON.stringify(app.sessions.get(sid))).not.toContain(KEY);
  });

  it('an environment key still works', async () => {
    await start();
    process.env[ENV_NAME] = ENV_KEY;
    const providers = app.services.apiProviders;
    const e = providers.registry.add({ label: 'Env cloud', protocol: 'openai-compatible', baseUrl: `${llm.origin}/v1`, key: { kind: 'env', name: ENV_NAME }, notes: '' });
    const id = await profile('codex', { providerId: e.id });
    await modelStep({ profiles: app.services.agents, env: process.env, providerKey: keyOf, maxTokens: 16 })(stepRequest({ profileId: id, prompt: 'hi' }) as ModelStepRequest);
    expect(llm.calls.filter((c) => c.url.endsWith('/chat/completions'))).toEqual([{ url: '/v1/chat/completions', auth: `Bearer ${ENV_KEY}` }]);
  });

  it('a missing key names the provider, not the key, and nothing is sent', async () => {
    await start();
    const id = await profile('claude');
    app.services.apiProviders.vault.remove(providerId);
    await expect(modelStep({ profiles: app.services.agents, env: {}, providerKey: keyOf, maxTokens: 16 })(stepRequest({ profileId: id, prompt: 'hi' }) as ModelStepRequest)).rejects.toThrow(/Anthropic test has no key/);
    expect(llm.calls).toHaveLength(0);
  });

  it('the key never reaches events, errors, settings or API responses', async () => {
    await start({ fail: true });
    const id = await profile('claude');
    const error = await modelStep({ profiles: app.services.agents, env: {}, providerKey: keyOf, maxTokens: 16 })(stepRequest({ profileId: id, prompt: 'hi' }) as ModelStepRequest).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(KEY);
    app.services.models.settings.save('chat', { providerId, model: 'claude-test', enabled: true });
    const chat = await app.services.models.chat()!.complete([{ role: 'user', content: 'ping' }]).catch((e: Error) => e);
    expect((chat as Error).message).not.toContain(KEY);
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Vault key log' } })).body.project;
    const sid = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, profileId: id, prompt: 'go' } })).body.session.id;
    await waitFor(async () => app.sessions.get(sid)!.status === 'completed');
    expect(app.sessions.get(sid)!.events.some((e) => e.kind === 'log')).toBe(true);
    for (const url of ['/api/providers', '/api/models', '/api/agents/profiles', '/api/audit', `/api/sessions/${sid}`]) expect(JSON.stringify((await app.json(url)).body), url).not.toContain(KEY);
    expect(JSON.stringify(app.sessions.get(sid))).not.toContain(KEY);
  });
});

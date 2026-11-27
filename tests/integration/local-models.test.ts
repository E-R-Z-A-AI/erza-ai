import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProbeResponse, AgentProfileResponse, LocalServersResponse, ModelPullResponse, ProviderPreset, ProvidersResponse } from '../../contracts/api.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

// Model servers on this computer, played by scripted HTTP servers on loopback: detection, Ollama's pull stream,
// the one tool-call test, and the provider plus profile the guided "Add an agent" flow creates.
type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void;
const servers: http.Server[] = [];
async function fake(handler: Handler): Promise<string> {
  const server = http.createServer((req, res) => { let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => handler(req, res, body)); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => { s.closeAllConnections(); s.close(resolve); }))); });

const json = (res: http.ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const TAGS = { models: [
  { name: 'qwen3:8b', size: 5_200_000_000, capabilities: ['completion', 'tools'] },
  { name: 'tiny-chat', size: 1_000_000, capabilities: ['completion'] },
  { name: 'embed-only', size: 600_000_000, capabilities: ['embedding'] },
] };

// Presets of our own, so the real servers that may run on this machine are never asked.
function presetsFile(entries: Partial<ProviderPreset>[]): string {
  const file = path.join(tempDir('presets'), 'presets.json');
  fs.writeFileSync(file, JSON.stringify(entries.map((e) => ({ docs: '', keyEnv: '', ...e }))));
  return file;
}
const send = <T>(app: TestApp, url: string, body?: unknown, method = 'POST') => app.json<T>(url, { method, body });
const addProvider = async (app: TestApp, body: Record<string, unknown>) => (await send<ProvidersResponse>(app, '/api/providers', body)).body.providers.find((p) => p.baseUrl === body.baseUrl)!;

describe('model servers on this computer', () => {
  it('finds a running server with its models, sizes and tool support, and says what to start when none answers', async () => {
    const ollama = await fake((req, res) => (req.url === '/api/tags' ? json(res, 200, TAGS) : json(res, 404, {})));
    const studio = await fake((req, res) => (req.url === '/v1/models' ? json(res, 200, { data: [{ id: 'local-model' }] }) : json(res, 404, {})));
    const app = makeApp({ ACC_PROVIDER_PRESETS_FILE: presetsFile([
      { id: 'ollama-local', label: 'Ollama on this computer', protocol: 'ollama', baseUrl: 'http://127.0.0.1:9', start: 'ollama serve', install: 'https://ollama.example/download' },
      { id: 'lm', label: 'LM Studio on this computer', protocol: 'openai-compatible', baseUrl: `${studio}/v1` },
      { id: 'cloud', label: 'Cloud', protocol: 'openai-compatible', baseUrl: 'https://cloud.example/v1', keyEnv: 'CLOUD_KEY' },
      { id: 'whisper', label: 'whisper', protocol: 'whisper-cpp', baseUrl: 'http://127.0.0.1:9' },
    ]) });
    await addProvider(app, { label: 'My Ollama', protocol: 'ollama', baseUrl: ollama });
    const { servers: found } = (await app.json<LocalServersResponse>('/api/providers/local?protocols=openai-compatible,ollama')).body;
    expect(found.map((s) => s.label)).toEqual(['My Ollama', 'Ollama on this computer', 'LM Studio on this computer']);
    expect(found[0]).toMatchObject({ running: true, problem: null, providerId: expect.any(String) });
    expect(found[0].models).toEqual([
      { id: 'embed-only', bytes: 600_000_000, tools: false, chat: false },
      { id: 'qwen3:8b', bytes: 5_200_000_000, tools: true, chat: true },
      { id: 'tiny-chat', bytes: 1_000_000, tools: false, chat: true },
    ]);
    expect(found[1]).toMatchObject({ running: false, providerId: null, models: [], preset: { start: 'ollama serve', install: 'https://ollama.example/download' } });
    expect(found[2]).toMatchObject({ running: true, models: [{ id: 'local-model', bytes: null, tools: null, chat: true }] });
  });

  it('ships a Hugging Face preset on its OpenAI-compatible router, with the token in HF_TOKEN', async () => {
    const app = makeApp();
    const { presets } = (await app.json<ProvidersResponse>('/api/providers')).body;
    expect(presets.find((p) => p.id === 'huggingface')).toEqual({
      id: 'huggingface', label: 'Hugging Face Inference Providers', protocol: 'openai-compatible', baseUrl: 'https://router.huggingface.co/v1',
      docs: 'https://huggingface.co/docs/inference-providers/index', keyEnv: 'HF_TOKEN', start: '', install: '', library: '', local: false,
      keyPage: expect.stringMatching(/^https:\/\/huggingface\.co\/settings\/tokens\/new/),
    });
    expect(presets.find((p) => p.id === 'ollama-local')).toMatchObject({ start: 'ollama serve', install: expect.stringMatching(/^https:\/\//) });
  });
});

describe('downloading a model through Ollama', () => {
  const pullOf = async (app: TestApp, id: string) => (await app.json<ModelPullResponse>(`/api/providers/${id}/pull`)).body.pull;

  it('follows the pull stream to the end, adds up the size of every part, and notes only the name and size', async () => {
    let asked: unknown = null;
    let tags = 0;
    const ollama = await fake((req, res, body) => {
      if (req.url === '/api/tags') { tags++; return json(res, 200, TAGS); }
      asked = JSON.parse(body);
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const line of [
        { status: 'pulling manifest' },
        { status: 'pulling a1', digest: 'sha256:a1', total: 3_000_000_000, completed: 1_000_000_000 },
        { status: 'pulling b2', digest: 'sha256:b2', total: 500, completed: 500 },
        { status: 'pulling a1', digest: 'sha256:a1', total: 3_000_000_000, completed: 3_000_000_000 },
        { status: 'verifying sha256 digest' }, { status: 'success' },
      ]) res.write(`${JSON.stringify(line)}\n`);
      res.end();
    });
    const app = makeApp();
    const p = await addProvider(app, { label: 'Ollama', protocol: 'ollama', baseUrl: ollama });
    await send(app, `/api/providers/${p.id}/models`, undefined, 'GET');
    const started = await send<ModelPullResponse>(app, `/api/providers/${p.id}/pull`, { name: 'hf.co/someone/Some-Model-GGUF:Q4_K_M' });
    expect(started.status).toBe(202);
    const done = await waitFor(async () => { const pull = await pullOf(app, p.id); return pull?.state !== 'running' && pull; }, 10_000);
    expect(asked).toEqual({ model: 'hf.co/someone/Some-Model-GGUF:Q4_K_M', stream: true });
    expect(done).toMatchObject({ state: 'done', phase: 'success', completed: 3_000_000_500, total: 3_000_000_500, error: null });
    const row = app.services.audit.snapshot({ area: 'providers' }).rows.find((r) => r.action === 'model download');
    expect(row).toMatchObject({ outcome: 'done', detail: 'hf.co/someone/Some-Model-GGUF:Q4_K_M (3.00 GB) into Ollama' });
    // The model list is asked again, so the new model shows up.
    await send(app, `/api/providers/${p.id}/models`, undefined, 'GET');
    expect(tags).toBe(2);
  });

  it('cancels a running download, holds a second one back, and reports an error line as a failure', async () => {
    let fail = false;
    const ollama = await fake((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      if (fail) { res.end(`${JSON.stringify({ error: 'pull model manifest: file does not exist' })}\n`); return; }
      res.write(`${JSON.stringify({ status: 'pulling a1', digest: 'sha256:a1', total: 9_000_000_000, completed: 10 })}\n`);
    });
    const app = makeApp();
    const p = await addProvider(app, { label: 'Ollama', protocol: 'ollama', baseUrl: ollama });
    await send(app, `/api/providers/${p.id}/pull`, { name: 'qwen3:8b' });
    await waitFor(async () => (await pullOf(app, p.id))?.total === 9_000_000_000, 10_000);
    const second = await send<{ error: string }>(app, `/api/providers/${p.id}/pull`, { name: 'llama3.2' });
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/still downloading/);
    expect((await send<ModelPullResponse>(app, `/api/providers/${p.id}/pull`, undefined, 'DELETE')).body.pull).toMatchObject({ state: 'cancelled' });
    expect(await waitFor(async () => { const pull = await pullOf(app, p.id); return pull?.state !== 'running' && pull; }, 10_000)).toMatchObject({ state: 'cancelled' });
    fail = true;
    await send(app, `/api/providers/${p.id}/pull`, { name: 'no-such-model' });
    expect(await waitFor(async () => { const pull = await pullOf(app, p.id); return pull?.state !== 'running' && pull; }, 10_000)).toMatchObject({ state: 'failed', error: 'pull model manifest: file does not exist' });
  });

  it('refuses a bad name, a server that is not this computer, and a server that is not Ollama', async () => {
    const app = makeApp();
    const local = await addProvider(app, { label: 'Ollama', protocol: 'ollama', baseUrl: 'http://127.0.0.1:9' });
    const lan = await addProvider(app, { label: 'Ollama on the LAN', protocol: 'ollama', baseUrl: 'http://192.168.1.20:11434' });
    const studio = await addProvider(app, { label: 'LM Studio', protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1' });
    for (const name of ['', 'qwen3; rm -rf /', '../etc/passwd', 'https://evil.example/model', 'hf.co/onlyuser', 'a b', 'x'.repeat(600)]) {
      const r = await send<{ error: string }>(app, `/api/providers/${local.id}/pull`, { name });
      expect(r.status, name).toBe(400);
      expect(r.body.error).toMatch(/hf\.co\/user\/repository/);
    }
    expect((await send<{ error: string }>(app, `/api/providers/${lan.id}/pull`, { name: 'qwen3' })).body.error).toMatch(/not on this computer/);
    expect((await send<{ error: string }>(app, `/api/providers/${studio.id}/pull`, { name: 'qwen3' })).body.error).toMatch(/not an Ollama server/);
    expect(await pullOf(app, local.id)).toBeNull();
  });
});

describe('testing a model for agent work, and the agent the guided flow creates', () => {
  const responses = (output: unknown[], status = 200): Handler => (req, res, body) => {
    if (req.url === '/v1/models') return json(res, 200, { data: [{ id: 'qwen3:8b' }] });
    if (req.url !== '/v1/responses') return json(res, 404, {});
    const asked = JSON.parse(body) as { tools: { name: string }[]; model: string };
    json(res, status, status === 200 ? { model: asked.model, output: asked.tools[0].name === 'ping' ? output : [] } : { error: 'nope' });
  };

  it('passes a model that calls the tool, fails one that only talks, and explains a server without the Responses API', async () => {
    const app = makeApp();
    const calls = await fake(responses([{ type: 'reasoning' }, { type: 'function_call', name: 'ping', arguments: '{}' }]));
    const talks = await fake(responses([{ type: 'message', content: [{ type: 'output_text', text: 'pong' }] }]));
    const old = await fake((_req, res) => json(res, 404, { error: 'not found' }));
    const probe = (baseUrl: string) => send<AgentProbeResponse>(app, '/api/agents/probe', { baseUrl, protocol: 'ollama', model: 'qwen3:8b' });
    expect((await probe(calls)).body).toMatchObject({ ok: true, detail: expect.stringContaining('called a tool') });
    expect((await probe(talks)).body).toMatchObject({ ok: false, detail: expect.stringContaining('did not call the tool') });
    expect((await probe(old)).body).toMatchObject({ ok: false, detail: expect.stringContaining('Responses API') });
    expect((await send<{ error: string }>(app, '/api/agents/probe', { baseUrl: 'https://cloud.example/v1', protocol: 'openai-compatible', model: 'm' })).status).toBe(400);
    for (const aimed of [`${calls}/api/pull#`, `${calls}/api/pull?x=`, calls.replace('://', '://u:p@')]) expect((await probe(aimed)).status, aimed).toBe(400);
  });

  it('creates the provider once and a Codex profile pointed at its OpenAI-compatible address, ready to use', async () => {
    const ollama = await fake(responses([{ type: 'function_call', name: 'ping' }]));
    const app = makeApp({ ACC_CODEX_PATH: process.execPath });
    const provider = await addProvider(app, { label: 'Ollama on this computer', protocol: 'ollama', baseUrl: ollama, key: { kind: 'none' } });
    const tested = await send<AgentProbeResponse>(app, '/api/agents/probe', { providerId: provider.id, model: 'qwen3:8b' });
    expect(tested.body.ok).toBe(true);
    const created = await send<AgentProfileResponse>(app, '/api/agents/profiles', { label: 'مساعد محلي', runtime: 'codex', model: 'qwen3:8b', providerId: provider.id });
    expect(created.status).toBe(201);
    expect(created.body.definition).toMatchObject({ runtime: 'codex', model: 'qwen3:8b', providerId: provider.id, baseUrl: '', command: '' });
    expect(created.body.profile).toMatchObject({ label: 'مساعد محلي', local: true, service: 'Ollama on this computer', available: true, problem: null });
    expect(app.services.agents.resolve(created.body.definition!.id)).toMatchObject({ runtime: 'codex', model: 'qwen3:8b', launch: { baseUrl: `${ollama}/v1` } });
  });

  it('tests a cloud provider only after consent and with its key variable set', async () => {
    const app = makeApp();
    const provider = await addProvider(app, { label: 'Hugging Face', protocol: 'openai-compatible', baseUrl: 'https://router.example/v1', key: { kind: 'env', name: 'HF_TEST_UNSET_TOKEN' } });
    const probe = () => send<{ error: string }>(app, '/api/agents/probe', { providerId: provider.id, model: 'openai/gpt-oss-120b:groq' });
    expect((await probe()).body.error).toMatch(/Agree to send requests/);
    app.services.apiProviders.registry.grant(provider.id);
    expect((await probe()).body.error).toMatch(/Set HF_TEST_UNSET_TOKEN/);
  });
});

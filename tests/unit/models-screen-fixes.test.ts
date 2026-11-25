import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectLocal } from '../../server/src/features/api-providers/index.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

interface Call { url: string; method: string; body: unknown }
let calls: Call[];
let answer: (call: Call) => Response | unknown;

beforeEach(() => {
  calls = [];
  answer = () => ({});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call: Call = { url: String(url), method: init.method ?? 'GET', body: init.body };
    calls.push(call);
    const out = answer(call);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => vi.unstubAllGlobals());

type View = { categories: { category: string; ready: boolean; problem: string | null; settings: { model: string; providerId: string }; health: { state: string; detail: string }; avoid: string[] }[] };
const cat = (b: View, name: string) => b.categories.find((c) => c.category === name)!;
const OLLAMA = 'http://127.0.0.1:11434';
const TAGS = { models: [{ name: 'qwen3-vl:8b', size: 6e9 }, { name: 'bge-m3', size: 1e9 }, { name: 'qwen2.5:7b', size: 4e9 }] };

async function withProviders() {
  const app = makeApp();
  const add = async (body: object) => (await app.json<{ providers: { id: string }[] }>('/api/providers', { method: 'POST', body })).body.providers.at(-1)!.id;
  const a = await add({ label: 'Ollama A', protocol: 'ollama', baseUrl: OLLAMA, key: { kind: 'none' } });
  const b = await add({ label: 'Ollama B', protocol: 'ollama', baseUrl: 'http://127.0.0.1:11435', key: { kind: 'none' } });
  return { app, a, b };
}

describe('Models screen fixes', () => {
  it('a model picked on one provider is not carried to another', async () => {
    const { app, a, b } = await withProviders();
    await app.json('/api/models/ocr', { method: 'PUT', body: { providerId: a, model: 'qwen3-vl:8b' } });
    const same = await app.json<View>('/api/models/ocr', { method: 'PUT', body: { providerId: a } });
    expect(cat(same.body, 'ocr').settings.model).toBe('qwen3-vl:8b');
    const moved = await app.json<View>('/api/models/ocr', { method: 'PUT', body: { providerId: b } });
    expect(cat(moved.body, 'ocr').settings.model).toBe('');
    expect(cat(moved.body, 'ocr').problem).toMatch(/model/i);
    const both = await app.json<View>('/api/models/ocr', { method: 'PUT', body: { providerId: a, model: 'bge-m3' } });
    expect(cat(both.body, 'ocr').settings.model).toBe('bge-m3');
  });

  it('a test result is forgotten when the model, address or provider changes', async () => {
    const { app, a } = await withProviders();
    await app.json('/api/models/chat', { method: 'PUT', body: { providerId: a, model: 'qwen2.5:7b' } });
    answer = (c) => (c.url.endsWith('/api/chat') ? { message: { content: 'ok' }, done: true } : TAGS);
    const tested = await app.json<View>('/api/models/chat/test', { method: 'POST' });
    expect(cat(tested.body, 'chat').health.state).toBe('ok');
    expect(cat((await app.json<View>('/api/models')).body, 'chat').health.state).toBe('ok');
    const switched = await app.json<View>('/api/models/chat', { method: 'PUT', body: { model: 'qwen3-vl:8b' } });
    expect(cat(switched.body, 'chat').health.state).toBe('not-tested');
  });

  it('a test without a file asks the provider for its models and fails for a model it does not serve', async () => {
    const { app, a } = await withProviders();
    answer = () => TAGS;
    await app.json('/api/models/ocr', { method: 'PUT', body: { providerId: a, model: 'qwen3-vl:8b' } });
    expect(cat((await app.json<View>('/api/models/ocr/test', { method: 'POST' })).body, 'ocr').health.state).toBe('ok');
    await app.json('/api/models/ocr', { method: 'PUT', body: { model: 'no-such-model' } });
    const failed = cat((await app.json<View>('/api/models/ocr/test', { method: 'POST' })).body, 'ocr').health;
    expect(failed).toMatchObject({ state: 'failed' });
    expect(failed.detail).toContain('does not list the model no-such-model');
  });

  it('models that cannot do a job are named per category so the switch list can leave them out', async () => {
    const { app, a } = await withProviders();
    answer = () => TAGS;
    await app.json(`/api/providers/${a}/test`, { method: 'POST' });
    const view = (await app.json<View>('/api/models')).body;
    expect(cat(view, 'chat').avoid).toEqual(['bge-m3']);
    expect(cat(view, 'ocr').avoid).toEqual(['bge-m3']);
    expect(cat(view, 'embeddings').avoid.sort()).toEqual(['qwen2.5:7b', 'qwen3-vl:8b']);
  });

  it('a chat model that refuses temperature is asked again without it, and remembered', async () => {
    const dir = tempDir('models');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_MODEL_CHAT_ADAPTER: 'openai-compatible', ACC_MODEL_CHAT_URL: `${OLLAMA}/v1`, ACC_MODEL_CHAT_MODEL: 'new-model' });
    const models = new ModelServices(config, new Store(dir), () => {});
    const sentBodies = () => calls.filter((c) => c.url.endsWith('/chat/completions')).map((c) => JSON.parse(c.body as string) as Record<string, unknown>);
    answer = (c) => (c.body && 'temperature' in JSON.parse(c.body as string)
      ? new Response('{"error":{"message":"`temperature` is deprecated for this model."}}', { status: 400 })
      : { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    const chat = models.chat()!;
    expect(await chat.complete([{ role: 'user', content: 'x' }])).toBe('ok');
    expect(sentBodies().map((b) => 'temperature' in b)).toEqual([true, false]);
    await chat.complete([{ role: 'user', content: 'y' }]);
    expect(sentBodies().map((b) => 'temperature' in b)).toEqual([true, false, false]);
  });

  it('a whisper.cpp server that lists no models is running when its address answers', async () => {
    const config = loadConfig(isolatedEnv(tempDir('detect')));
    answer = (c) => (c.url.includes(':8080') ? new Response('whisper', { status: 200 }) : new Response('', { status: 500 }));
    const found = await detectLocal([], [{ id: 'w', label: 'whisper.cpp', protocol: 'whisper-cpp', baseUrl: 'http://127.0.0.1:8080', docs: '', keyEnv: '', start: '', install: '', library: '', keyPage: '', local: true }], ['whisper-cpp'], config);
    expect(found[0]).toMatchObject({ running: true, problem: null, models: [] });
    answer = () => { throw new Error('refused'); };
    expect((await detectLocal([], [{ id: 'w', label: 'whisper.cpp', protocol: 'whisper-cpp', baseUrl: 'http://127.0.0.1:8080', docs: '', keyEnv: '', start: '', install: '', library: '', keyPage: '', local: true }], ['whisper-cpp'], config))[0]).toMatchObject({ running: false });
  });
});

describe('a provider that was removed while a service still names it', () => {
  it('says so, offers nothing to test, and keeps the service off until another is chosen', () => {
    const dir = tempDir('removed');
    new Store(dir).writeJson('models.json', { settings: { chat: { providerId: 'provider-gone', model: 'm' } }, consent: {} });
    const models = new ModelServices(loadConfig(isolatedEnv(dir)), new Store(dir), () => {});
    expect(models.status('chat').problem).toBe('The model service this used was removed: choose another.');
    expect(models.chat()).toBeNull();
    expect(models.references().find((r) => r.use.id === 'chat')?.providerId).toBe('provider-gone');
  });
});

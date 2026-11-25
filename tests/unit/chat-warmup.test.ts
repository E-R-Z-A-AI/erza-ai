import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { AssistantRouteResponse } from '../../contracts/api.ts';
import type { ChatService } from '../../server/src/features/models/index.ts';
import { ChatWarmup, type WarmupDeps } from '../../server/src/features/models/warmup.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const servers: http.Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); }))); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A stand-in for Ollama: /api/version answers, a chat with no messages loads the model, a chat on a model not loaded is slow.
function fakeOllama(loadMs: number, coldMs: number) {
  const loaded = new Set<string>();
  const warms: string[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      if (req.url === '/api/version') { res.end(JSON.stringify({ version: 'fake' })); return; }
      const body = JSON.parse(raw || '{}') as { model: string; messages?: unknown[]; format?: { properties?: Record<string, unknown> } };
      if (!body.messages) { warms.push(body.model); await sleep(loadMs); loaded.add(body.model); res.end('{}'); return; }
      if (!loaded.has(body.model)) await sleep(coldMs);
      const content = body.format?.properties?.route ? JSON.stringify({ reason: 'a question', route: 'answer', target: 'none', confidence: 0.95 }) : JSON.stringify({ answer: 'Paris.', sources: ['none'] });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ message: { content }, done_reason: 'stop' }));
    });
  });
  servers.push(server);
  return { server, warms, loaded };
}
const listen = async (server: http.Server, port = 0) => { await new Promise<void>((r) => server.listen(port, '127.0.0.1', r)); return (server.address() as AddressInfo).port; };
const freePort = async () => { const s = http.createServer(); const port = await listen(s); await new Promise((r) => s.close(r)); return port; };

function warmup(url: string, over: Partial<WarmupDeps> = {}, env: Record<string, string> = {}) {
  const config = loadConfig({ ...isolatedEnv(tempDir('warm')), ACC_OLLAMA_START_WAIT_MS: '5000', ...env });
  let warmed = 0;
  const chat: ChatService = { id: 'ollama:m', complete: async () => '', warm: async () => { warmed++; } };
  const started: { executable: string; env: NodeJS.ProcessEnv }[] = [];
  const lines: string[] = [];
  const w = new ChatWarmup({
    config, settings: () => ({ ...config.modelServices.chat, adapter: 'ollama', url, model: 'm', enabled: true }), chat: () => chat,
    ollama: () => 'C:/fake/ollama.exe', start: (executable, e) => { started.push({ executable, env: e }); }, log: (l) => lines.push(l), ...over,
  });
  return { w, started, lines, warmed: () => warmed };
}

describe('warming the chat model', () => {
  it('starts ollama serve when Ollama on this computer is installed but not answering, then loads the model', async () => {
    const port = await freePort();
    const { server } = fakeOllama(0, 0);
    process.env.ANTHROPIC_API_KEY = 'sk-should-not-pass';
    try {
      const t = warmup(`http://127.0.0.1:${port}`, { start: (executable, env) => { t.started.push({ executable, env }); void listen(server, port); } });
      await t.w.start();
      expect(t.started).toHaveLength(1);
      expect(t.started[0]!.executable).toBe('C:/fake/ollama.exe');
      expect(t.started[0]!.env.OLLAMA_HOST).toBe(`127.0.0.1:${port}`);
      expect(t.started[0]!.env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(t.lines).toEqual([expect.stringMatching(/Ollama was not running, so ERZA started it/)]);
      expect(t.warmed()).toBe(1);
      expect(t.w.problem).toBeNull();
    } finally { delete process.env.ANTHROPIC_API_KEY; }
  });

  it('never starts anything for an Ollama on another computer', async () => {
    const t = warmup('http://192.0.2.10:11434');
    await t.w.start();
    expect(t.started).toHaveLength(0);
    expect(t.warmed()).toBe(1);
  });

  it('does not start it when it is running, and says when it is not installed or did not come up', async () => {
    const { server } = fakeOllama(0, 0);
    const running = warmup(`http://127.0.0.1:${await listen(server)}`);
    await running.w.start();
    expect(running.started).toHaveLength(0);
    const missing = warmup(`http://127.0.0.1:${await freePort()}`, { ollama: () => null });
    await missing.w.start();
    expect(missing.started).toHaveLength(0);
    expect(missing.w.problem).toBe('not-installed');
    const stuck = warmup(`http://127.0.0.1:${await freePort()}`, {}, { ACC_OLLAMA_START_WAIT_MS: '300' });
    await stuck.w.start();
    expect(stuck.started).toHaveLength(1);
    expect(stuck.w.problem).toBe('did-not-start');
  });

  it('does nothing when prewarm is off, and a wait never outlasts its limit', async () => {
    const off = warmup('http://192.0.2.10:11434', {}, { ACC_MODEL_CHAT_PREWARM: '0' });
    await off.w.start();
    expect(off.warmed()).toBe(0);
    const config = loadConfig({ ...isolatedEnv(tempDir('warm')) });
    const slow = new ChatWarmup({ config, settings: () => config.modelServices.chat, chat: () => ({ id: 'x', complete: async () => '', warm: async () => { await sleep(2_000); } }) });
    const t0 = Date.now();
    await slow.ready(100);
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
});

describe('the quick assistant and a cold local model', () => {
  const app = async (loadMs: number, coldMs: number) => {
    const ollama = fakeOllama(loadMs, coldMs);
    const url = `http://127.0.0.1:${await listen(ollama.server)}`;
    const a = makeApp({ ACC_MODEL_CHAT_ADAPTER: 'ollama', ACC_MODEL_CHAT_URL: url, ACC_MODEL_CHAT_MODEL: 'a', ACC_ASSISTANT_TIMEOUT_MS: '600', ACC_ASSISTANT_ANSWER_TIMEOUT_MS: '600' });
    return { a, ollama, url };
  };
  const ask = (a: ReturnType<typeof makeApp>, text: string) => a.json<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text } });

  it('a request while the model loads waits for the load, then answers within the routing limit', async () => {
    const { a, ollama } = await app(800, 3_000);
    void a.services.models.prewarm();
    const r = await ask(a, 'what is the capital of France?');
    expect(r.status).toBe(200);
    expect(r.body.answer?.text).toBe('Paris.');
    expect(ollama.warms).toEqual(['a']);
  });

  it('a request on a model nobody loaded loads it first instead of timing out', async () => {
    const { a, ollama } = await app(800, 3_000);
    const r = await ask(a, 'what is the capital of France?');
    expect(r.body.answer?.text).toBe('Paris.');
    expect(ollama.warms).toEqual(['a']);
  });

  it('changing the Chat model loads the new one', async () => {
    const { a, ollama } = await app(0, 0);
    await a.json('/api/models/chat', { method: 'PUT', body: { model: 'b' } });
    await waitFor(async () => ollama.warms.includes('b'));
  });

  it('a routing call that times out on a cold model says it may still be loading, not to check the key', async () => {
    const { a } = await app(0, 3_000);
    a.services.models.warmup.ready = async () => {};
    const r = await ask(a, 'what is the capital of France?');
    expect(r.body.answer?.text).toMatch(/did not answer in time.*may still be loading/);
    expect(r.body.answer?.text).not.toMatch(/key/i);
  });
});

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';

export interface FakeOllamaModel { name: string; size: number; capabilities?: string[] }

export const GOOD_KEY = 'sk-fake-good-key-0123456789abcdef';

const DEFAULT_MODELS: FakeOllamaModel[] = [
  { name: 'qwen3-embedding:0.6b', size: 639_000_000, capabilities: ['embedding'] },
  { name: 'qwen2.5:7b', size: 4_700_000_000, capabilities: ['completion', 'tools'] },
  { name: 'qwen3-vl:8b', size: 6_100_000_000, capabilities: ['completion', 'vision'] },
];

const send = (res: http.ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const readJson = (req: http.IncomingMessage) => new Promise<Record<string, unknown>>((resolve) => {
  let text = '';
  req.on('data', (d) => { text += d; });
  req.on('end', () => { try { resolve(JSON.parse(text || '{}')); } catch { resolve({}); } });
});

// Stand-ins for the model servers on a computer: Ollama and whisper.cpp on loopback, and a keyed "cloud" API on the LAN address
// so it counts as another host. Every call is recorded in `calls`.
export interface FakeHosts {
  ollamaUrl: string;
  whisperUrl: string;
  cloudUrl: string;
  models: FakeOllamaModel[];
  calls: string[];
  ollamaUp: boolean;
  close: () => Promise<void>;
}

export const lanAddress = (): string | null => Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))?.address ?? null;

async function listen(handler: http.RequestListener, host: string): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

export async function startFakeHosts(options: { models?: FakeOllamaModel[]; whisper?: boolean } = {}): Promise<FakeHosts> {
  const state = { models: options.models ?? [...DEFAULT_MODELS], calls: [] as string[], ollamaUp: true };
  const ollama = await listen(async (req, res) => {
    state.calls.push(`ollama ${req.method} ${req.url}`);
    if (!state.ollamaUp) { req.socket.destroy(); return; }
    if (req.url === '/api/version') return send(res, 200, { version: '0.0.0-fake' });
    if (req.url === '/api/tags') return send(res, 200, { models: state.models });
    if (req.url === '/api/embed') { const b = await readJson(req); const n = Number(b.dimensions ?? 8); return send(res, 200, { embeddings: (b.input as string[]).map(() => Array.from({ length: n }, (_, i) => (i % 7) / 7)) }); }
    if (req.url === '/api/chat') return send(res, 200, { message: { content: 'ok' }, done: true });
    if (req.url === '/api/pull') {
      const b = await readJson(req);
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ status: 'pulling a1', digest: 'sha256:a1', total: 1000, completed: 500 })}\n`);
      return void setTimeout(() => { state.models.push({ name: String(b.model ?? b.name), size: 1000, capabilities: ['completion'] }); res.end(`${JSON.stringify({ status: 'success' })}\n`); }, 300);
    }
    return send(res, 404, {});
  }, '127.0.0.1');

  const whisper = options.whisper === false ? null : await listen((req, res) => {
    state.calls.push(`whisper ${req.method} ${req.url}`);
    if (req.url === '/' || req.url === '/health') { res.writeHead(200); return void res.end('whisper'); }
    return send(res, 200, { text: 'hello', segments: [] });
  }, '127.0.0.1');

  const lan = lanAddress();
  const cloud = lan ? await listen(async (req, res) => {
    state.calls.push(`cloud ${req.method} ${req.url}`);
    const key = (req.headers['x-api-key'] as string | undefined) ?? req.headers.authorization?.replace(/^Bearer /, '');
    if (key !== GOOD_KEY) return send(res, 401, { error: { message: `invalid key ${key ? 'provided' : 'missing'}` } });
    if (req.url?.startsWith('/v1/models')) return send(res, 200, { object: 'list', data: [{ id: 'fake-haiku' }, { id: 'fake-sonnet' }] });
    if (req.url === '/v1/chat/completions') return send(res, 200, { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] });
    if (req.url === '/v1/embeddings') return send(res, 200, { data: [{ embedding: [0.1, 0.2, 0.3, 0.4], index: 0 }] });
    return send(res, 404, {});
  }, '0.0.0.0') : null;

  return {
    ollamaUrl: `http://127.0.0.1:${ollama.port}`,
    whisperUrl: whisper ? `http://127.0.0.1:${whisper.port}` : '',
    cloudUrl: cloud && lan ? `http://${lan}:${cloud.port}` : '',
    get models() { return state.models; },
    set models(v) { state.models = v; },
    get calls() { return state.calls; },
    get ollamaUp() { return state.ollamaUp; },
    set ollamaUp(v) { state.ollamaUp = v; },
    close: async () => { for (const s of [ollama.server, whisper?.server, cloud?.server]) { s?.closeAllConnections(); s?.close(); } },
  };
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) {
  const hosts = await startFakeHosts();
  console.log(JSON.stringify({ ollama: hosts.ollamaUrl, whisper: hosts.whisperUrl, cloud: hosts.cloudUrl, key: GOOD_KEY }));
  setInterval(() => {}, 1 << 30);
}

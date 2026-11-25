import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }
let calls: Call[];
let reply: (call: Call) => unknown;

beforeEach(() => {
  calls = [];
  reply = () => ({});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit & { headers?: Record<string, string> }) => {
    const call: Call = { url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body };
    calls.push(call);
    const out = reply(call);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.TEST_MODEL_KEY; });

function setup(env: Record<string, string> = {}) {
  const dir = tempDir('models');
  const config = loadConfig({ ...isolatedEnv(dir), ...env });
  const store = new Store(dir);
  const rows: AuditNote[] = [];
  const models = new ModelServices(config, store, (n) => rows.push(n));
  return { dir, config, store, rows, models };
}

const LOCAL = 'http://127.0.0.1:9';
const sent = (c: Call) => JSON.parse(c.body as string);
function audioFile(name = 'a.mp3') {
  const file = path.join(tempDir('audio'), name);
  fs.writeFileSync(file, Buffer.from('not really audio'));
  return file;
}

describe('embedding adapters', () => {
  it('openai-compatible: request shape, ordering by index, truncation with re-normalisation', async () => {
    const { models } = setup({ ACC_MODEL_EMBEDDINGS_ADAPTER: 'openai-compatible', ACC_MODEL_EMBEDDINGS_URL: `${LOCAL}/v1/`, ACC_MODEL_EMBEDDINGS_MODEL: 'emb', ACC_MODEL_EMBEDDINGS_DIMENSIONS: '2' });
    reply = () => ({ data: [{ index: 1, embedding: [0, 3, 4] }, { index: 0, embedding: [3, 4, 100] }] });
    const service = models.embeddings()!;
    expect(service.id).toBe('openai-compatible:emb:2');
    const [a, b] = await service.embed(['x', 'y'], 'document');
    expect(calls[0]).toMatchObject({ url: `${LOCAL}/v1/embeddings`, method: 'POST' });
    expect(sent(calls[0]!)).toEqual({ model: 'emb', input: ['x', 'y'], dimensions: 2, encoding_format: 'float' });
    expect(Array.from(a!)).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    expect(Array.from(b!)).toEqual([expect.closeTo(0), expect.closeTo(1)]);
  });

  it('ollama: embed request, exact-size vectors untouched, too-short vectors rejected', async () => {
    const { models } = setup({ ACC_MODEL_EMBEDDINGS_ADAPTER: 'ollama', ACC_MODEL_EMBEDDINGS_URL: LOCAL, ACC_MODEL_EMBEDDINGS_MODEL: 'nomic', ACC_MODEL_EMBEDDINGS_DIMENSIONS: '3' });
    reply = () => ({ embeddings: [[1, 2, 3]] });
    const [v] = await models.embeddings()!.embed(['hi'], 'query');
    expect(calls[0]!.url).toBe(`${LOCAL}/api/embed`);
    expect(sent(calls[0]!)).toEqual({ model: 'nomic', input: ['hi'], dimensions: 3 });
    expect(Array.from(v!)).toEqual([1, 2, 3]);
    reply = () => ({ embeddings: [[1, 2]] });
    await expect(models.embeddings()!.embed(['hi'], 'query')).rejects.toThrow(/2 numbers per vector/);
  });
});

describe('ocr adapters', () => {
  const png = () => { const f = path.join(tempDir('img'), 'p.png'); fs.writeFileSync(f, 'PNGDATA'); return f; };

  it('openai-compatible sends an image_url part, and a file part for pdf', async () => {
    const { models, config } = setup({ ACC_MODEL_OCR_ADAPTER: 'openai-compatible', ACC_MODEL_OCR_URL: LOCAL, ACC_MODEL_OCR_MODEL: 'vlm', ACC_MODEL_OCR_ACCEPTS: 'image/png,application/pdf' });
    reply = () => ({ choices: [{ message: { content: '# text' } }] });
    const ocr = models.ocr()!;
    expect(await ocr.toMarkdown({ path: png(), mime: 'image/png' })).toBe('# text');
    const body = sent(calls[0]!);
    expect(calls[0]!.url).toBe(`${LOCAL}/chat/completions`);
    expect(body.model).toBe('vlm');
    expect(body.messages[0].content[0]).toEqual({ type: 'text', text: config.modelOcrPrompt });
    expect(body.messages[0].content[1]).toEqual({ type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from('PNGDATA').toString('base64')}` } });
    const pdf = path.join(tempDir('pdf'), 'd.pdf');
    fs.writeFileSync(pdf, 'PDF');
    await ocr.toMarkdown({ path: pdf, mime: 'application/pdf' });
    expect(sent(calls[1]!).messages[0].content[1]).toMatchObject({ type: 'file', file: { filename: 'd.pdf' } });
  });

  it('ollama chat carries base64 images and drops non-image types from accepts', async () => {
    const { models } = setup({ ACC_MODEL_OCR_ADAPTER: 'ollama', ACC_MODEL_OCR_URL: LOCAL, ACC_MODEL_OCR_MODEL: 'llava', ACC_MODEL_OCR_ACCEPTS: 'image/png,application/pdf' });
    reply = () => ({ message: { content: 'read' } });
    const ocr = models.ocr()!;
    expect(ocr.accepts).toEqual(['image/png']);
    expect(await ocr.toMarkdown({ path: png(), mime: 'image/png' })).toBe('read');
    expect(calls[0]!.url).toBe(`${LOCAL}/api/chat`);
    expect(sent(calls[0]!)).toMatchObject({ model: 'llava', stream: false, messages: [{ role: 'user', images: [Buffer.from('PNGDATA').toString('base64')] }] });
  });

  it('refuses a type that is not accepted and an oversize file before any request', async () => {
    const { models } = setup({ ACC_MODEL_OCR_ADAPTER: 'ollama', ACC_MODEL_OCR_URL: LOCAL, ACC_MODEL_OCR_MODEL: 'm', ACC_MODEL_MAX_FILE_BYTES: '3' });
    await expect(models.ocr()!.toMarkdown({ path: png(), mime: 'image/png' })).rejects.toThrow(/limited to 3/);
    await expect(models.ocr()!.toMarkdown({ path: png(), mime: 'image/gif' })).rejects.toThrow(/not set to accept image\/gif/);
    expect(calls).toHaveLength(0);
  });
});

describe('chat adapters', () => {
  it('refuse a reply cut off at the token limit only where the whole reply is used', async () => {
    for (const [adapter, cut, whole] of [
      ['ollama', { message: { content: '# half a file' }, done_reason: 'length' }, { message: { content: '# a file' }, done_reason: 'stop' }],
      ['openai-compatible', { choices: [{ message: { content: '# half a file' }, finish_reason: 'length' }] }, { choices: [{ message: { content: '# a file' }, finish_reason: 'stop' }] }],
    ] as const) {
      const { models } = setup({ ACC_MODEL_CHAT_ADAPTER: adapter, ACC_MODEL_CHAT_URL: LOCAL, ACC_MODEL_CHAT_MODEL: 'm' });
      reply = () => cut;
      await expect(models.chat()!.complete([{ role: 'user', content: 'x' }], { whole: true })).rejects.toThrow(/token limit/);
      expect(await models.chat()!.complete([{ role: 'user', content: 'x' }])).toBe('# half a file');
      reply = () => whole;
      expect(await models.chat()!.complete([{ role: 'user', content: 'x' }], { whole: true })).toBe('# a file');
    }
  });
});

describe('decision adapter', () => {
  it('systemone: posts model, state and questions to /v1/systemone with the key, and refuses a reply missing an answer', async () => {
    process.env.TEST_MODEL_KEY = 'secret';
    const { models } = setup({ ACC_MODEL_DECISIONS_ADAPTER: 'systemone', ACC_MODEL_DECISIONS_URL: `${LOCAL}/`, ACC_MODEL_DECISIONS_MODEL: 'jev-latest', ACC_MODEL_DECISIONS_KEY_ENV: 'TEST_MODEL_KEY' });
    reply = () => ({ model: 'jev-1.14.0', answers: { hot: { type: 'noul', noul: 0.93 } }, usage: { input_tokens: 9, output_tokens: 0 } });
    const questions = { hot: { type: 'noul' as const, instructions: 'Is it hot?' } };
    expect(await models.decisions()!.ask({ s: 'boiling' }, questions)).toEqual({ hot: { type: 'noul', noul: 0.93 } });
    expect(calls[0]!.url).toBe(`${LOCAL}/v1/systemone`);
    expect(calls[0]!.headers.authorization).toBe('Bearer secret');
    expect(sent(calls[0]!)).toEqual({ model: 'jev-latest', state: { s: 'boiling' }, questions });
    reply = () => ({ answers: {} });
    await expect(models.decisions()!.ask({ s: 'boiling' }, questions)).rejects.toThrow(/hot/);
    reply = () => ({ answers: { hot: { type: 'choice', choice: 'x', probabilities: {} } } });
    await expect(models.decisions()!.ask({ s: 'boiling' }, questions)).rejects.toThrow(/malformed for hot/);
    const pick = { which: { type: 'choice' as const, criteria: { a: 'A', b: 'B' } } };
    reply = () => ({ answers: { which: { type: 'choice', choice: 'zzz', probabilities: { zzz: 1 } } } });
    await expect(models.decisions()!.ask({}, pick)).rejects.toThrow(/malformed for which/);
    reply = () => ({ answers: { which: { type: 'choice', choice: 'a', probabilities: { a: 0.9, b: 0.1 } } } });
    await expect(models.decisions()!.ask({}, pick)).resolves.toMatchObject({ which: { choice: 'a' } });
  });
});

describe('transcription adapters', () => {
  const verbose = { text: '(speaker 1) hello (speaker 2) hi', duration: 4, segments: [
    { start: 0.5, end: 1.25, text: ' hello ', speaker: 'speaker 1' }, { start: 1.25, end: 3, text: ' hi', speaker: '?' }] };

  it('openai-compatible: verbose_json by default, diarized_json with chunking when asked', async () => {
    const plain = setup({ ACC_MODEL_TRANSCRIPTION_ADAPTER: 'openai-compatible', ACC_MODEL_TRANSCRIPTION_URL: LOCAL, ACC_MODEL_TRANSCRIPTION_MODEL: 'w' });
    reply = () => ({ text: 'hello there', language: 'en', duration: 2, segments: [] });
    const out = await plain.models.transcriber()!.transcribe({ path: audioFile(), mime: 'audio/mpeg' });
    const form = calls[0]!.body as FormData;
    expect(calls[0]!.url).toBe(`${LOCAL}/audio/transcriptions`);
    expect(form.get('model')).toBe('w');
    expect(form.get('response_format')).toBe('verbose_json');
    expect(form.get('chunking_strategy')).toBeNull();
    expect((form.get('file') as File).name).toBe('a.mp3');
    expect(out).toEqual({ text: 'hello there', segments: [{ startMs: 0, endMs: 2000, speaker: null, text: 'hello there' }], language: 'en' });

    const diar = setup({ ACC_MODEL_TRANSCRIPTION_ADAPTER: 'openai-compatible', ACC_MODEL_TRANSCRIPTION_URL: LOCAL, ACC_MODEL_TRANSCRIPTION_MODEL: 'w', ACC_MODEL_TRANSCRIPTION_DIARIZE: 'openai-diarized-json' });
    await diar.models.transcriber()!.transcribe({ path: audioFile(), mime: 'audio/mpeg' });
    const f2 = calls[1]!.body as FormData;
    expect(f2.get('response_format')).toBe('diarized_json');
    expect(f2.get('chunking_strategy')).toBe('auto');
  });

  it('whisper-cpp: /inference, no model field, diarize flag only when set; maps seconds to ms and "?" to null', async () => {
    const off = setup({ ACC_MODEL_TRANSCRIPTION_ADAPTER: 'whisper-cpp', ACC_MODEL_TRANSCRIPTION_URL: LOCAL });
    reply = () => verbose;
    await off.models.transcriber()!.transcribe({ path: audioFile(), mime: 'audio/mpeg' });
    expect(calls[0]!.url).toBe(`${LOCAL}/inference`);
    const f = calls[0]!.body as FormData;
    expect(f.get('model')).toBeNull();
    expect(f.get('diarize')).toBeNull();
    expect(f.get('response_format')).toBe('verbose_json');

    const on = setup({ ACC_MODEL_TRANSCRIPTION_ADAPTER: 'whisper-cpp', ACC_MODEL_TRANSCRIPTION_URL: LOCAL, ACC_MODEL_TRANSCRIPTION_DIARIZE: 'whisper-cpp' });
    const out = await on.models.transcriber()!.transcribe({ path: audioFile(), mime: 'audio/mpeg' });
    expect((calls[1]!.body as FormData).get('diarize')).toBe('true');
    expect(out.segments).toEqual([
      { startMs: 500, endMs: 1250, speaker: 'speaker 1', text: 'hello' },
      { startMs: 1250, endMs: 3000, speaker: null, text: 'hi' },
    ]);
    expect(out.text).toBe('hello hi');
  });
});

describe('where a service runs', () => {
  const status = (url: string) => setup({ ACC_MODEL_OCR_ADAPTER: 'ollama', ACC_MODEL_OCR_URL: url, ACC_MODEL_OCR_MODEL: 'm' }).models.status('ocr');

  it('loopback is local; LAN and cloud hosts are cloud', () => {
    for (const url of ['http://localhost:1', 'http://127.0.0.5:1', 'http://[::1]:1']) expect(status(url).cloud, url).toBe(false);
    for (const url of ['http://x.localhost:1', 'https://api.openai.com/v1', 'http://192.168.1.5:11434', 'http://10.0.0.2']) expect(status(url).cloud, url).toBe(true);
  });

  it('cloud needs consent for its host; changing the host resets it; local never asks', () => {
    const { models } = setup({ ACC_MODEL_OCR_ADAPTER: 'ollama', ACC_MODEL_OCR_URL: 'https://a.example.com', ACC_MODEL_OCR_MODEL: 'm' });
    expect(models.status('ocr').problem).toMatch(/consent to send data to a\.example\.com/);
    expect(models.ocr()).toBeNull();
    models.settings.grant('ocr', 'a.example.com');
    expect(models.status('ocr').problem).toBeNull();
    expect(models.ocr()).not.toBeNull();
    models.settings.save('ocr', { url: 'https://b.example.com' });
    expect(models.status('ocr')).toMatchObject({ consent: null, host: 'b.example.com' });
    expect(models.status('ocr').problem).toMatch(/consent/);
    models.settings.save('ocr', { url: 'https://a.example.com' });
    expect(models.status('ocr').consent).not.toBeNull();
    models.settings.revoke('ocr');
    expect(models.status('ocr').consent).toBeNull();
    expect(status(LOCAL).problem).toBeNull();
  });
});

describe('settings', () => {
  it('env supplies defaults, a saved field overrides, null resets to env', () => {
    const { models } = setup({ ACC_MODEL_OCR_ADAPTER: 'ollama', ACC_MODEL_OCR_URL: LOCAL, ACC_MODEL_OCR_MODEL: 'env-model', ACC_MODEL_OCR_ENABLED: '0' });
    expect(models.settings.effective('ocr')).toMatchObject({ adapter: 'ollama', model: 'env-model', enabled: false });
    expect(models.status('ocr').problem).toBe('Turned off.');
    models.settings.save('ocr', { model: 'mine', enabled: true });
    expect(models.settings.effective('ocr')).toMatchObject({ model: 'mine', enabled: true });
    expect(models.settings.overridden('ocr').sort()).toEqual(['enabled', 'model']);
    models.settings.save('ocr', { model: null });
    expect(models.settings.effective('ocr').model).toBe('env-model');
    expect(models.settings.overridden('ocr')).toEqual(['enabled']);
  });

  it('rejects unknown fields and bad values, saving nothing', () => {
    const { models } = setup();
    const bad: Record<string, unknown>[] = [
      { nope: 1 }, { adapter: 'whisper-cpp' }, { adapter: 'bogus' }, { url: 'ftp://x' }, { url: 'http://user:pw@x' }, { url: 'not a url' },
      { keyEnv: 'sk-abc 123' }, { dimensions: 0 }, { dimensions: 1.5 }, { accepts: ['nonsense'] }, { enabled: 'yes' }, { sample: 'relative.png' }, { diarize: 'whisper-cpp' }, { model: 'x'.repeat(501) },
    ];
    for (const body of bad) expect(() => models.settings.save('ocr', body), JSON.stringify(body)).toThrow();
    expect(models.settings.overridden('ocr')).toEqual([]);
    expect(() => models.settings.save('transcription', { diarize: 'whisper-cpp' })).not.toThrow();
    expect(() => models.settings.save('transcription', { accepts: [' Audio/MPEG ', 'audio/mpeg'] })).not.toThrow();
    expect(models.settings.effective('transcription').accepts).toEqual(['audio/mpeg']);
  });

  it('problems: missing adapter, dimensions, accepts, model, unset key variable', () => {
    const { models } = setup({ ACC_MODEL_EMBEDDINGS_ADAPTER: 'ollama', ACC_MODEL_EMBEDDINGS_URL: LOCAL });
    expect(models.status('ocr').problem).toMatch(/choose a model service/);
    expect(models.status('embeddings').problem).toMatch(/model name/);
    models.settings.save('embeddings', { model: 'm' });
    expect(models.status('embeddings').problem).toMatch(/vector size/);
    models.settings.save('embeddings', { dimensions: 4, keyEnv: 'TEST_MODEL_KEY' });
    expect(models.status('embeddings')).toMatchObject({ keyPresent: false, problem: expect.stringContaining('TEST_MODEL_KEY') });
  });

  it('reads the key from the named variable at call time and never stores it', async () => {
    process.env.TEST_MODEL_KEY = 'sk-secret-value';
    const { models, dir } = setup({ ACC_MODEL_EMBEDDINGS_ADAPTER: 'ollama', ACC_MODEL_EMBEDDINGS_URL: LOCAL, ACC_MODEL_EMBEDDINGS_MODEL: 'm', ACC_MODEL_EMBEDDINGS_DIMENSIONS: '2' });
    models.settings.save('embeddings', { keyEnv: 'TEST_MODEL_KEY' });
    reply = () => ({ embeddings: [[1, 0]] });
    await models.embeddings()!.embed(['x'], 'query');
    expect(calls[0]!.headers.authorization).toBe('Bearer sk-secret-value');
    models.meter.flush();
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toContain('sk-secret-value');
  });
});

describe('meter', () => {
  const embedEnv = { ACC_MODEL_EMBEDDINGS_ADAPTER: 'ollama', ACC_MODEL_EMBEDDINGS_URL: LOCAL, ACC_MODEL_EMBEDDINGS_MODEL: 'm', ACC_MODEL_EMBEDDINGS_DIMENSIONS: '1' };

  it('refuses calls past the daily cap without sending them, and counts failures', async () => {
    const { models, rows } = setup({ ...embedEnv, ACC_MODEL_CALLS_PER_DAY: '2' });
    reply = () => ({ embeddings: [[1]] });
    const service = models.embeddings()!;
    await service.embed(['a'], 'query');
    reply = () => new Response('boom', { status: 500 });
    await expect(service.embed(['a'], 'query')).rejects.toThrow(/answered 500: boom/);
    await expect(service.embed(['a'], 'query')).rejects.toThrow(/daily limit of 2 embeddings calls/);
    expect(calls).toHaveLength(2);
    expect(models.meter.usageOf('embeddings')).toMatchObject({ calls: 2, failures: 1, limit: 2 });
    expect(models.meter.health('embeddings').state).toBe('failed');
    models.meter.flush();
    expect(rows.map((r) => r.outcome).sort()).toEqual(['failed', 'ok', 'refused: daily limit']);
  });

  it('runs at most the configured calls at once and queues the rest', async () => {
    const { models } = setup({ ...embedEnv, ACC_MODEL_MAX_CONCURRENT: '2' });
    let active = 0, peak = 0;
    const gates: (() => void)[] = [];
    vi.stubGlobal('fetch', async () => {
      active++; peak = Math.max(peak, active);
      await new Promise<void>((r) => gates.push(r));
      active--;
      return new Response(JSON.stringify({ embeddings: [[1]] }));
    });
    const service = models.embeddings()!;
    const all = Promise.all([1, 2, 3, 4].map(() => service.embed(['x'], 'query')));
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect(active).toBe(2);
    gates.splice(0).forEach((g) => g());
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    gates.splice(0).forEach((g) => g());
    await all;
    expect(peak).toBe(2);
  });

  it('writes one aggregated Activity row per window and never the content', async () => {
    const { models, rows } = setup({ ...embedEnv, ACC_MODEL_ACTIVITY_WINDOW_MS: '3600000' });
    reply = () => ({ embeddings: [[1]] });
    const service = models.embeddings()!;
    for (let i = 0; i < 3; i++) await service.embed(['super private passage'], 'document');
    expect(rows).toHaveLength(0);
    models.meter.flush();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ area: 'models', action: 'embeddings calls', outcome: 'ok' });
    expect(rows[0]!.detail).toMatch(/ollama at 127\.0\.0\.1: 3 calls, \d+ bytes sent/);
    expect(JSON.stringify(rows)).not.toContain('private');
    models.meter.flush();
    expect(rows).toHaveLength(1);
  });

  it('keeps usage across a restart on the same day', async () => {
    const a = setup(embedEnv);
    reply = () => ({ embeddings: [[1]] });
    await a.models.embeddings()!.embed(['x'], 'query');
    const again = new ModelServices(a.config, a.store, () => {});
    expect(again.meter.usageOf('embeddings').calls).toBe(1);
  });
});

describe('model routes', () => {
  const env = { ACC_MODEL_OCR_ADAPTER: 'ollama', ACC_MODEL_OCR_URL: LOCAL, ACC_MODEL_OCR_MODEL: 'm' };
  type View = { categories: { category: string; ready: boolean; cloud: boolean; consent: string | null; saved: string[]; settings: { model: string }; health: { state: string; detail: string } }[] };
  const ocr = (b: View) => b.categories.find((c) => c.category === 'ocr')!;

  it('404 for an unknown category on every verb', async () => {
    const app = makeApp(env);
    for (const [method, p] of [['PUT', '/api/models/bogus'], ['POST', '/api/models/bogus/test'], ['POST', '/api/models/bogus/consent'], ['POST', '/api/models/bogus/revoke']] as const) {
      expect((await app.json(p, { method, body: {} })).status, p).toBe(404);
    }
  });

  it('409 consent on a local service; consent on a cloud one is recorded and shown', async () => {
    const local = makeApp(env);
    expect((await local.json('/api/models/ocr/consent', { method: 'POST' })).status).toBe(409);
    const cloud = makeApp({ ...env, ACC_MODEL_OCR_URL: 'https://ocr.example.com' });
    expect(ocr((await cloud.json<View>('/api/models')).body)).toMatchObject({ ready: false, cloud: true, consent: null });
    expect(ocr((await cloud.json<View>('/api/models/ocr/consent', { method: 'POST' })).body)).toMatchObject({ ready: true, consent: expect.any(String) });
  });

  it('PUT validates, returns the view with saved fields, and 400s unknown settings', async () => {
    const app = makeApp(env);
    expect((await app.json('/api/models/ocr', { method: 'PUT', body: { nope: 1 } })).status).toBe(400);
    const ok = await app.json<View>('/api/models/ocr', { method: 'PUT', body: { model: 'other' } });
    expect(ocr(ok.body)).toMatchObject({ saved: ['model'], settings: { model: 'other' } });
  });

  it('test of a service that is not ready is 409; a ready one is probed with a stubbed endpoint', async () => {
    const app = makeApp();
    expect((await app.json('/api/models/ocr/test', { method: 'POST' })).status).toBe(409);
    const ready = makeApp(env);
    const result = await ready.json<View>('/api/models/ocr/test', { method: 'POST' });
    expect(ocr(result.body).health).toMatchObject({ state: 'ok', detail: 'The endpoint answered. No file was sent.' });
    expect(calls.map((c) => c.url)).toEqual([`${LOCAL}/api/version`]);
  });

  it('refuses a provider whose protocol cannot serve the category, and does not offer it', async () => {
    const app = makeApp();
    const made = await app.json<{ providers: { id: string; label: string }[] }>('/api/providers', { method: 'POST', body: { label: 'Claude API', protocol: 'anthropic-compatible', baseUrl: 'https://api.anthropic.example/v1', key: { kind: 'none' } } });
    const id = made.body.providers.find((p) => p.label === 'Claude API')!.id;
    const refused = await app.json<{ error: string }>('/api/models/embeddings', { method: 'PUT', body: { providerId: id } });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('does not serve embeddings');
    expect((await app.json('/api/models/transcription', { method: 'PUT', body: { providerId: id } })).status).toBe(400);
    expect((await app.json('/api/models/chat', { method: 'PUT', body: { providerId: id, model: 'm' } })).status).toBe(200);
    const view = (await app.json<{ categories: { category: string; protocols: string[] }[] }>('/api/models')).body.categories;
    expect(view.find((c) => c.category === 'embeddings')!.protocols).not.toContain('anthropic-compatible');
    expect(view.find((c) => c.category === 'chat')!.protocols).toContain('anthropic-compatible');
  });

  it('a provider already saved for a category it cannot serve is not ready and sends nothing', async () => {
    const app = makeApp();
    const made = await app.json<{ providers: { id: string; label: string }[] }>('/api/providers', { method: 'POST', body: { label: 'Claude API', protocol: 'anthropic-compatible', baseUrl: 'https://api.anthropic.example/v1', key: { kind: 'none' } } });
    const id = made.body.providers.find((p) => p.label === 'Claude API')!.id;
    // Written past save(), as a file from before the check would be.
    (app.services.models.settings as unknown as { saved: { settings: Record<string, unknown> } }).saved.settings.embeddings = { dimensions: 8, providerId: id };
    expect(app.services.models.status('embeddings')).toMatchObject({ settings: { adapter: null }, problem: expect.stringContaining('does not serve embeddings') });
    expect(app.services.models.embeddings()).toBeNull();
  });
});

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { voiceRoutes } from '../../server/src/features/voice/routes.ts';
import { fetchVerified } from '../../server/src/features/voice/speech/download.ts';
import { SpeechSetup, type SpeechModels } from '../../server/src/features/voice/speech/setup.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const ZIP = Buffer.from('zip-bytes'.repeat(500));
const MODEL = Buffer.from('model-bytes'.repeat(3_000));
const FAKE_SERVER = 'require("http").createServer((q,r)=>r.end("ok")).listen(Number(process.argv[1]),"127.0.0.1")';

let dir: string;
let server: http.Server;
let base: string;
let hits: string[];
let dropOnce = false;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-'));
  hits = [];
  dropOnce = false;
  server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    const body = req.url === '/bin.zip' ? ZIP : MODEL;
    const from = /bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1];
    const start = from ? Number(from) : 0;
    res.writeHead(from ? 206 : 200, { 'content-length': body.length - start });
    if (dropOnce && req.url === '/model.bin' && !from) { res.write(body.subarray(0, 4_000)); setTimeout(() => res.destroy(), 20); return; }
    res.end(body.subarray(start));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

const plan = (url: string, sha256: string, dest: string) => ({ url, sha256, dest, fetch, idleMs: 2_000, retries: 3, onBytes: () => {} });

describe('fetchVerified', () => {
  it('keeps a download that matches its checksum', async () => {
    const dest = path.join(dir, 'm.bin');
    await fetchVerified(plan(`${base}/model.bin`, sha(MODEL), dest));
    expect(fs.readFileSync(dest).equals(MODEL)).toBe(true);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);
  });
  it('refuses a download that does not match, and leaves nothing under the final name', async () => {
    const dest = path.join(dir, 'm.bin');
    await expect(fetchVerified(plan(`${base}/model.bin`, 'f'.repeat(64), dest))).rejects.toThrow(/checksum/);
    expect(fs.existsSync(dest)).toBe(false);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);
  });
  it('resumes a transfer that broke half way', async () => {
    dropOnce = true;
    const dest = path.join(dir, 'm.bin');
    await fetchVerified(plan(`${base}/model.bin`, sha(MODEL), dest));
    expect(fs.readFileSync(dest).equals(MODEL)).toBe(true);
    expect(hits.filter((u) => u === '/model.bin').length).toBeGreaterThan(1);
  });
});

function setup(over: Record<string, string> = {}, free = true) {
  const config = loadConfig({
    ACC_DATA_DIR: dir, ACC_VOICE_SPEECH_BIN_URL: `${base}/bin.zip`, ACC_VOICE_SPEECH_BIN_SHA256: sha(ZIP), ACC_VOICE_SPEECH_BIN_BYTES: String(ZIP.length),
    ACC_VOICE_SPEECH_MODEL_URL: `${base}/model.bin`, ACC_VOICE_SPEECH_MODEL_SHA256: sha(MODEL), ACC_VOICE_SPEECH_MODEL_BYTES: String(MODEL.length), ...over,
  } as NodeJS.ProcessEnv);
  const pointed: string[] = [];
  const models: SpeechModels = { free: () => free && pointed.length === 0, point: (u) => { pointed.push(u); } };
  const speech = new SpeechSetup({
    config, models, audit: () => {}, platform: true, log: () => {},
    extract: (_zip, into) => { fs.mkdirSync(path.join(into, 'Release'), { recursive: true }); fs.writeFileSync(path.join(into, config.speechBinEntry), 'exe'); },
    launch: (_f, port) => ({ command: process.execPath, args: ['-e', FAKE_SERVER, String(port)] }),
  });
  return { config, speech, pointed };
}

describe('SpeechSetup', () => {
  it('offers the download, then downloads, starts the service and points the adapter at it', async () => {
    const { config, speech, pointed } = setup();
    expect(speech.status()).toMatchObject({ phase: 'offer', bytes: ZIP.length + MODEL.length });
    await speech.begin();
    expect(speech.status().phase).toBe('ready');
    expect(pointed).toHaveLength(1);
    expect(pointed[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect((await fetch(pointed[0])).status).toBe(200);
    expect(config.services.some((s) => s.name === 'whisper')).toBe(true);
    speech.stop();
  });
  it('starts by itself once installed, without downloading again', async () => {
    const first = setup();
    await first.speech.begin();
    first.speech.stop();
    hits.length = 0;
    const again = setup();
    await again.speech.resume();
    expect(hits).toEqual([]);
    expect(again.pointed).toHaveLength(1);
    again.speech.stop();
  });
  it('does nothing on start when it was never set up', async () => {
    const { speech, pointed } = setup();
    await speech.resume();
    expect(pointed).toEqual([]);
    expect(hits).toEqual([]);
  });
  it('never overrides a transcription service the person already set', async () => {
    const { speech, pointed } = setup({}, false);
    expect(speech.status().phase).toBe('none');
    await speech.begin();
    expect(pointed).toEqual([]);
    expect(hits).toEqual([]);
  });
  it('never overrides a managed whisper from the environment', async () => {
    const { speech } = setup({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'x', ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:1' });
    await speech.begin();
    expect(speech.status().phase).toBe('none');
    expect(hits).toEqual([]);
  });
  it('downloads nothing while the setting is off', async () => {
    const { speech } = setup({ ACC_VOICE_AUTO_SETUP: '0' });
    await speech.begin();
    expect(speech.status().phase).toBe('none');
    expect(hits).toEqual([]);
  });
  it('reports a wrong download and offers it again', async () => {
    const { speech } = setup({ ACC_VOICE_SPEECH_MODEL_SHA256: 'a'.repeat(64) });
    await speech.begin();
    expect(speech.status()).toMatchObject({ phase: 'failed', error: expect.stringMatching(/checksum/) });
  });
});

describe('POST /api/voice/speech/setup', () => {
  let started: SpeechSetup | null = null;
  afterEach(() => started?.stop());
  const app = (kind: string | null) => {
    const { config, speech } = setup();
    started = speech;
    const hono = new Hono();
    hono.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 403));
    hono.use(async (c, next) => { if (kind) (c.set as (k: string, v: unknown) => void)(CREDENTIAL_KEY, { kind }); await next(); });
    hono.route('/', voiceRoutes({ config, transcriber: () => null, audit: () => {}, speech }));
    return hono;
  };
  it('is refused from the command-line token and from anyone not signed in on the page', async () => {
    expect((await app('token').request('/api/voice/speech/setup', { method: 'POST' })).status).toBe(403);
    expect((await app(null).request('/api/voice/speech/setup', { method: 'POST' })).status).toBe(403);
    expect(hits).toEqual([]);
  });
  it('starts for the person on this computer', async () => {
    const res = await app('browser').request('/api/voice/speech/setup', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(['downloading', 'offer']).toContain(((await res.json()) as { phase: string }).phase);
    await vi.waitFor(() => expect(started?.status().phase).toBe('ready'), { timeout: 10_000 });
  });
});

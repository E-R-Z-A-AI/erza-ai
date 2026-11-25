import fs from 'node:fs';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { VoiceSettings, VoiceTranscript } from '../../contracts/api.ts';
import { voiceRoutes } from '../../server/src/features/voice/routes.ts';
import { makeApp } from '../support/app.ts';
import { FakeTranscriber } from '../support/model-fakes.ts';

const audio = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const post = (app: ReturnType<typeof makeApp>, type: string, body: Uint8Array = audio) =>
  app.request('/api/voice/transcribe', { method: 'POST', body, headers: { 'content-type': type } });

describe('voice input', () => {
  it('says to set up transcription when no service is there', async () => {
    const app = makeApp();
    const r = await post(app, 'audio/webm');
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: string }).error).toBe('Set up transcription in Models.');
  });

  it('transcribes a recording through a temporary file it removes, and audits size and length only', async () => {
    const app = makeApp();
    const asr = new FakeTranscriber([{ startMs: 0, endMs: 1_200, speaker: null, text: 'add a' }, { startMs: 1_200, endMs: 2_600, speaker: null, text: 'login page' }], ['audio/webm', 'audio/wav']);
    asr.language = 'en';
    app.services.models.transcriber = () => asr;
    const r = await post(app, 'audio/webm;codecs=opus');
    expect(r.status).toBe(200);
    expect(await r.json() as VoiceTranscript).toEqual({ text: 'add a login page', segments: asr.segments, language: 'en' });
    expect(asr.calls[0].mime).toBe('audio/webm');
    expect(asr.calls[0].path.startsWith(app.config.voiceTempDir)).toBe(true);
    expect(fs.existsSync(asr.calls[0].path)).toBe(false);
    const row = app.services.audit.snapshot({ area: 'models' }).rows.find((x) => x.action === 'voice transcribed')!;
    expect(row.detail).toMatch(/^8 bytes, 3s of audio, \d+ ms$/);
    expect(row.detail).not.toContain('login');
  });

  it('refuses other types, types the service does not take, empty and oversized recordings', async () => {
    const app = makeApp({ ACC_VOICE_MAX_BYTES: '16' });
    app.services.models.transcriber = () => new FakeTranscriber([], ['audio/webm']);
    expect((await post(app, 'text/plain')).status).toBe(415);
    expect((await post(app, 'audio/ogg')).status).toBe(415);
    expect((await post(app, 'audio/webm', new Uint8Array())).status).toBe(400);
    expect((await post(app, 'audio/webm', new Uint8Array(17))).status).toBe(413);
  });

  it('hands the vocabulary prompt to the service and cleans the text it returns', async () => {
    const app = makeApp({ ACC_VOICE_PROMPT: 'commit, push' });
    const asr = new FakeTranscriber([{ startMs: 0, endMs: 900, speaker: null, text: 'عمل commit [BLANK_AUDIO]' }], ['audio/webm']);
    app.services.models.transcriber = () => asr;
    const r = await post(app, 'audio/webm');
    expect((await r.json() as VoiceTranscript).text).toBe('عمل commit');
    expect(asr.options[0]).toMatchObject({ prompt: 'commit, push', diarize: false });
  });

  it('reports how to record and which local voices exist', async () => {
    const app = makeApp({ ACC_VOICE_SILENCE_MS: '900' });
    const body = await (await app.request('/api/voice/config')).json() as VoiceSettings;
    expect(body).toMatchObject({ silenceMs: 900, partialMs: 0, bargeIn: false, speaks: { ar: false, en: false } });
    expect(body.stopPhrases).toContain('خلص');
  });

  it('speaks through the local voice, 503 without one, and audits length only', async () => {
    const app = makeApp();
    const json = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    expect((await app.request('/api/voice/speak', json({ text: 'hi', lang: 'en' }))).status).toBe(503);
    expect((await app.request('/api/voice/speak', json({}))).status).toBe(400);
    const rows: string[] = [];
    const wav = Buffer.from('RIFFfake');
    const voice = new Hono().route('/', voiceRoutes({ config: app.config, transcriber: () => null, audit: (e) => { rows.push(String(e.detail)); }, speaker: { has: (l) => l === 'ar', speak: async () => wav } }));
    const ok = await voice.request('/api/voice/speak', json({ text: 'مرحبا', lang: 'ar' }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('audio/wav');
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(wav);
    expect(rows[0]).toMatch(/^5 characters, ar, \d+ ms$/);
  });
});

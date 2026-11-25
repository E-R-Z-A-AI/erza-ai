import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { VoiceSettings, VoiceStatus, VoiceTranscript } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Transcriber } from '../models/index.ts';
import { cleanTranscript } from './cleanup.ts';
import { byPersonHere } from '../../shared/security.ts';
import { transcriptionState } from './availability.ts';
import type { SpeechSetup } from './speech/setup.ts';
import { voiceStatus } from './status.ts';
import { piperSpeaker, type Speaker } from './tts.ts';

// On silence whisper often repeats a piece of the prompt it was given; such a transcript is nothing heard.
// One word alone is kept: "push" or "commit" may well be what was said.
export function echoesPrompt(text: string, prompt: string): boolean {
  const norm = (t: string) => t.replace(/[\u064B-\u0652\u0640]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
  const said = norm(text);
  return said.split(' ').length >= 2 && norm(prompt).includes(said);
}

export interface VoiceRouteDeps { config: Config; transcriber: () => Transcriber | null; audit: Audit; speaker?: Speaker; transcriptionUrl?: () => string | null; speech?: SpeechSetup }

// The recording lives only as long as the call; the audit keeps its size and length, never what was said.
export function voiceRoutes({ config, transcriber, audit, speaker = piperSpeaker(config), transcriptionUrl = () => null, speech }: VoiceRouteDeps): Hono {
  const app = new Hono();
  const limit = bodyLimit({ maxSize: config.voiceMaxBytes, onError: (c) => c.json({ error: `A recording may be at most ${config.voiceMaxBytes} bytes.` }, 413) });

  app.post('/api/voice/transcribe', limit, async (c) => {
    const service = transcriber();
    if (!service) throw new HttpError('Set up transcription in Models.', 503);
    const mime = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!config.voiceAccepts.includes(mime)) throw new HttpError(`Send the recording as ${config.voiceAccepts.join(', ')}.`, 415);
    if (!service.accepts.includes(mime)) throw new HttpError(`The transcription service does not take ${mime}.`, 415);
    const audio = Buffer.from(await c.req.arrayBuffer());
    if (!audio.length) throw new HttpError('The recording is empty.');
    fs.mkdirSync(config.voiceTempDir, { recursive: true });
    const file = path.join(config.voiceTempDir, `${randomUUID()}.${mime.split('/')[1]}`);
    const started = Date.now();
    const note = (outcome: string, seconds?: number) => audit({ actor: 'person', area: 'models', action: 'voice transcribed', detail: `${audio.length} bytes${seconds === undefined ? '' : `, ${seconds}s of audio`}, ${Date.now() - started} ms`, outcome });
    try {
      fs.writeFileSync(file, audio);
      // Dictation is one person: no speaker labels, and the language set for voice rather than a guess on a few seconds.
      const result = await service.transcribe({ path: file, mime }, c.req.raw.signal, { diarize: false, language: config.voiceLanguage, prompt: config.voicePrompt });
      note('ok', Math.round((result.segments.at(-1)?.endMs ?? 0) / 1000));
      const text = echoesPrompt(result.text, config.voicePrompt) ? '' : cleanTranscript(result.text);
      return c.json({ text, segments: result.segments, language: result.language ?? null } satisfies VoiceTranscript);
    } catch (error) {
      note('failed');
      throw error;
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  app.get('/api/voice/config', (c) => c.json({
    silenceMs: config.voiceSilenceMs, silenceLevel: config.voiceSilenceLevel, noSpeechMs: config.voiceNoSpeechMs, partialMs: config.voicePartialMs,
    bargeIn: config.voiceBargeIn, idleRounds: config.voiceIdleRounds, stopPhrases: config.voiceStopPhrases,
    speaks: { ar: speaker.has('ar'), en: speaker.has('en') },
  } satisfies VoiceSettings));

  app.get('/api/voice/status', async (c) => {
    const state = speech?.status();
    const preparing = state?.phase === 'downloading' || state?.phase === 'starting';
    const transcription = preparing ? 'preparing' : await transcriptionState(config, transcriber(), transcriptionUrl());
    return c.json(voiceStatus(config, transcription, state) satisfies VoiceStatus);
  });

  app.post('/api/voice/speech/setup', async (c) => {
    if (!speech) throw new HttpError('Speech-to-text setup is not available here.', 404);
    if (!byPersonHere(c, config)) throw new HttpError('Speech-to-text is set up only on this computer, from the ERZA page.', 403);
    void speech.begin();
    return c.json(speech.status());
  });

  app.post('/api/voice/speak', async (c) => {
    const body = await c.req.json().catch(() => null) as { text?: unknown; lang?: unknown } | null;
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const lang = body?.lang === 'en' ? 'en' : body?.lang === 'ar' ? 'ar' : null;
    if (!text || !lang) throw new HttpError('Send the text and its language (ar or en).');
    if (!speaker.has(lang)) throw new HttpError('No local voice is set up for this language.', 503);
    const started = Date.now();
    try {
      const wav = await speaker.speak(text, lang, c.req.raw.signal);
      audit({ actor: 'person', area: 'models', action: 'voice spoken', detail: `${text.length} characters, ${lang}, ${Date.now() - started} ms`, outcome: 'ok' });
      return c.body(new Uint8Array(wav), 200, { 'content-type': 'audio/wav', 'cache-control': 'no-store' });
    } catch (error) {
      audit({ actor: 'person', area: 'models', action: 'voice spoken', detail: `${text.length} characters, ${lang}`, outcome: 'failed' });
      throw error;
    }
  });

  return app;
}

import { ApiError, upload } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { transcriptionNotice } from './availability.ts';
import { holdErza } from './erzaState.ts';
import { watchLevel } from './level.ts';
import { silenceDetector } from './silence.ts';
import { toWav } from './wav.ts';
import { voiceSettings } from './voiceSettings.ts';

export class VoiceError extends Error {
  constructor(message: string, readonly models = false, readonly setup = false) { super(message); }
}

export class NothingHeard extends VoiceError {}

export interface Recording {
  stop(): void;
  cancel(): void;
  // The audio once recording ends for any reason; null when cancelled or empty.
  done: Promise<Blob | null>;
}

let live = 0;
export const anyRecording = (): boolean => live > 0;

export interface RecordOptions {
  // End by itself after a pause in the speech, or when nobody speaks at all (then there is no audio).
  autoStop?: boolean;
  // Text so far, while still speaking; needs partialMs set on the bridge.
  onPartial?: (text: string) => void;
}

export async function startRecording({ autoStop = false, onPartial }: RecordOptions = {}): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new VoiceError('This browser cannot record audio.');
  const notice = await transcriptionNotice();
  if (notice) throw new VoiceError(notice.text, true, notice.setup);
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) {
    throw new VoiceError((e as Error).name === 'NotAllowedError' ? 'Microphone access was refused. Allow it in the browser to speak a message.' : `The microphone could not be opened: ${(e as Error).message}`);
  }
  const cfg = await voiceSettings();
  const recorder = new MediaRecorder(stream);
  const parts: Blob[] = [];
  const release = holdErza('listening');
  let cancelled = false;
  live++;
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const cancel = () => { cancelled = true; stop(); };
  const timer = setTimeout(stop, settings.voiceMaxMs);
  const detector = silenceDetector({ level: cfg.silenceLevel, silenceMs: cfg.silenceMs, noSpeechMs: cfg.noSpeechMs });
  const watching = autoStop && cfg.silenceMs > 0;
  const unwatch = watchLevel(stream, (level, now) => { const v = detector.push(level, now); if (!watching) return; if (v === 'stop') stop(); else if (v === 'nothing') cancel(); });
  let asking = false;
  let finished = false;
  const partial = () => {
    if (!onPartial || asking || finished || !parts.length) return;
    asking = true;
    void rawTranscribe(new Blob(parts, { type: recorder.mimeType || 'audio/webm' })).then((t) => { if (!finished && t) onPartial(t); }, () => {}).finally(() => { asking = false; });
  };
  const done = new Promise<Blob | null>((resolve) => {
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); partial(); };
    recorder.onstop = () => {
      clearTimeout(timer);
      finished = true;
      unwatch();
      stream.getTracks().forEach((t) => t.stop());
      live--;
      release();
      const audio = new Blob(parts, { type: recorder.mimeType || 'audio/webm' });
      resolve(cancelled || !audio.size || !detector.heard() ? null : audio);
    };
  });
  if (onPartial && cfg.partialMs > 0) recorder.start(cfg.partialMs); else recorder.start();
  return { stop, cancel, done };
}

async function rawTranscribe(audio: Blob): Promise<string> {
  const r = await upload<{ text?: string }>('/api/voice/transcribe', await toWav(audio));
  return r.text?.trim() ?? '';
}

// The bridge's local whisper turns the audio into text; nothing leaves the machine.
export async function transcribe(audio: Blob): Promise<string> {
  const release = holdErza('thinking');
  try {
    const text = await rawTranscribe(audio);
    if (!text) throw new NothingHeard('Nothing was heard in that recording.');
    return text;
  } catch (e) {
    if (e instanceof VoiceError) throw e;
    const status = e instanceof ApiError ? e.status : 0;
    throw new VoiceError(status === 404 ? 'This bridge does not offer voice input yet.' : (e as Error).message, status === 503);
  } finally { release(); }
}

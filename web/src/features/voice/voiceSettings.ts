import type { VoiceSettings } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

// What the bridge older than this feature, or not reachable, would give: record by hand, speak with the browser.
const FALLBACK: VoiceSettings = { silenceMs: 0, silenceLevel: 0.015, noSpeechMs: 8_000, partialMs: 0, bargeIn: false, idleRounds: 2, stopPhrases: ['stop'], speaks: { ar: false, en: false } };

let loaded: Promise<VoiceSettings> | null = null;

export function voiceSettings(): Promise<VoiceSettings> {
  loaded ??= api<VoiceSettings>('/api/voice/config').catch(() => { loaded = null; return FALLBACK; });
  return loaded;
}

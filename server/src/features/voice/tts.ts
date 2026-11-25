import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';

export type SpeechLang = 'ar' | 'en';

const LATIN_WORD = /[A-Za-z][A-Za-z0-9]*/g;

// Arabic is read by a voice that cannot pronounce Latin letters, so known English words are written the way a speaker says them.
export function forArabicVoice(text: string, say: Record<string, string>): string {
  return text.replace(LATIN_WORD, (w) => say[w.toLowerCase()] ?? w);
}

export interface Speaker {
  has(lang: SpeechLang): boolean;
  speak(text: string, lang: SpeechLang, signal?: AbortSignal): Promise<Buffer>;
}

type SpeakConfig = Pick<Config, 'voiceTtsBin' | 'voiceTtsVoiceAr' | 'voiceTtsVoiceEn' | 'voiceTtsMaxChars' | 'voiceTtsTimeoutMs' | 'voiceTtsSay' | 'voiceTempDir'>;

// Piper reads the text on stdin and writes a wav; one short process per call keeps nothing resident.
export function piperSpeaker(config: SpeakConfig): Speaker {
  const voiceOf = (lang: SpeechLang) => (lang === 'ar' ? config.voiceTtsVoiceAr : config.voiceTtsVoiceEn);
  const has = (lang: SpeechLang) => !!config.voiceTtsBin && !!voiceOf(lang);
  return {
    has,
    async speak(text, lang, signal) {
      if (!has(lang)) throw new Error(`No ${lang} voice is set up.`);
      const input = (lang === 'ar' ? forArabicVoice(text, config.voiceTtsSay) : text).slice(0, config.voiceTtsMaxChars);
      fs.mkdirSync(config.voiceTempDir, { recursive: true });
      const out = path.join(config.voiceTempDir, `${randomUUID()}.wav`);
      try {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(config.voiceTtsBin, ['--model', voiceOf(lang), '--output_file', out], { cwd: path.dirname(config.voiceTtsBin), stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(config.voiceTtsTimeoutMs)]) });
          child.on('error', reject);
          child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`The speech program stopped with code ${code}.`))));
          child.stdin.end(`${input.replace(/\s*\n\s*/g, ' ')}\n`);
        });
        return fs.readFileSync(out);
      } finally { fs.rmSync(out, { force: true }); }
    },
  };
}

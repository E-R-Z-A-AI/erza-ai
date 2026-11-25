import fs from 'node:fs';
import path from 'node:path';
import type { SettingOption, SpeechState, VoiceStatus } from '../../../../contracts/api.ts';
import { splitArgs, type Config } from '../../shared/config.ts';
import { modelFilesBeside, modelPathOf, WHISPER_SERVICE } from '../../shared/config/whisper-model.ts';

const MODEL_NOTES: [RegExp, string][] = [[/turbo.*q5/i, 'fast, default'], [/large-v3.*q5/i, 'most accurate, slower']];

const modelLabel = (file: string): string => {
  const note = MODEL_NOTES.find(([re]) => re.test(file))?.[1];
  const name = file.replace(/^ggml-/, '').replace(/\.bin$/, '');
  return note ? `${name}: ${note}` : file;
};

export const voiceOptions: Record<string, (env: NodeJS.ProcessEnv) => SettingOption[]> = {
  ACC_VOICE_LANGUAGE: () => [{ value: 'auto', label: 'Detect it' }, { value: 'ar', label: 'Arabic' }, { value: 'en', label: 'English' }],
  ACC_VOICE_WHISPER_MODEL: (env) => modelFilesBeside(splitArgs(env.ACC_SERVICE_WHISPER_ARGS ?? '')).map((file) => ({ value: file, label: modelLabel(file) })),
};

const exists = (file: string): boolean => !!file && fs.existsSync(file);

export function voiceStatus(config: Pick<Config, 'services' | 'voiceTtsBin' | 'voiceTtsVoiceAr' | 'voiceTtsVoiceEn'>, transcription: VoiceStatus['transcription'] = 'ready', speech: SpeechState = { phase: 'none', percent: 0, bytes: 0, error: null }): VoiceStatus {
  const spec = config.services.find((s) => s.name === WHISPER_SERVICE);
  const model = spec ? modelPathOf(spec.args) : null;
  const ar = exists(config.voiceTtsBin) && exists(config.voiceTtsVoiceAr);
  const en = exists(config.voiceTtsBin) && exists(config.voiceTtsVoiceEn);
  return {
    whisper: { managed: !!spec, model: model ? path.basename(model) : null, models: spec ? modelFilesBeside(spec.args) : [] },
    piper: { bin: exists(config.voiceTtsBin), ar, en },
    replyVoice: ar || en ? 'piper' : 'browser',
    transcription,
    speech,
  };
}

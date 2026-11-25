import { flag, fraction, int, list } from './parse.ts';

export interface VoiceConfig {
  voicePrompt: string;
  voiceWhisperModel: string;
  voiceTtsBin: string;
  voiceTtsVoiceAr: string;
  voiceTtsVoiceEn: string;
  voiceTtsMaxChars: number;
  voiceTtsTimeoutMs: number;
  voiceTtsSay: Record<string, string>;
  voiceSilenceMs: number;
  voiceSilenceLevel: number;
  voiceNoSpeechMs: number;
  voicePartialMs: number;
  voiceBargeIn: boolean;
  voiceIdleRounds: number;
  voiceProbeMs: number;
  voiceStopPhrases: string[];
}

const PROMPT = 'تمام، اعمل commit وبعدين push على الـ branch. شغّل الـ worktree من ERZA، وخلّي Claude أو Codex يراجع الـ git diff.';
const STOP = 'stop,stop listening,end,that is all,خلص,خلاص,وقف,اوقف,توقف,كفى,يكفي,ستوب,انهاء';
const SAY = 'git=جيت,commit=كوميت,push=بوش,pull=بول,branch=برانش,merge=ميرج,worktree=ووركتري,ERZA=إيرزا,Claude=كلود,Codex=كودكس,GitHub=جيت هب,API=إيه بي آي,server=سيرفر,test=تست,tests=تستات,deploy=ديبلوي,bug=باق,config=كونفيج';

// "word=spoken" pairs: what the Arabic voice says for an English word it cannot read.
function sayMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const at = pair.indexOf('=');
    if (at > 0) out[pair.slice(0, at).trim().toLowerCase()] = pair.slice(at + 1).trim();
  }
  return out;
}

export function voiceConfig(env: NodeJS.ProcessEnv): VoiceConfig {
  return {
    voicePrompt: env.ACC_VOICE_PROMPT ?? PROMPT,
    voiceWhisperModel: (env.ACC_VOICE_WHISPER_MODEL ?? '').trim(),
    voiceTtsBin: env.ACC_VOICE_TTS_BIN ?? '',
    voiceTtsVoiceAr: env.ACC_VOICE_TTS_VOICE_AR ?? '',
    voiceTtsVoiceEn: env.ACC_VOICE_TTS_VOICE_EN ?? '',
    voiceTtsMaxChars: int(env, 'ACC_VOICE_TTS_MAX_CHARS', 1_000),
    voiceTtsTimeoutMs: int(env, 'ACC_VOICE_TTS_TIMEOUT_MS', 30_000),
    voiceTtsSay: sayMap(env.ACC_VOICE_TTS_SAY ?? SAY),
    voiceSilenceMs: int(env, 'ACC_VOICE_SILENCE_MS', 1_500, 0),
    voiceSilenceLevel: fraction(env, 'ACC_VOICE_SILENCE_LEVEL', 0.015),
    voiceNoSpeechMs: int(env, 'ACC_VOICE_NO_SPEECH_MS', 8_000),
    voicePartialMs: int(env, 'ACC_VOICE_PARTIAL_MS', 0, 0),
    voiceBargeIn: flag(env, 'ACC_VOICE_BARGE_IN', false),
    voiceIdleRounds: int(env, 'ACC_VOICE_IDLE_ROUNDS', 2),
    voiceProbeMs: int(env, 'ACC_VOICE_PROBE_MS', 1_500),
    voiceStopPhrases: list(env.ACC_VOICE_STOP_PHRASES ?? STOP).map((p) => p.toLowerCase()),
  };
}

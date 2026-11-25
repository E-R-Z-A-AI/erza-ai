import path from 'node:path';
import { flag, int, type ConfigContext } from './parse.ts';

export interface VoiceSpeechConfig {
  speechAuto: boolean;
  speechDir: string;
  speechBinUrl: string;
  speechBinSha256: string;
  speechBinBytes: number;
  speechBinEntry: string;
  speechModelUrl: string;
  speechModelSha256: string;
  speechModelBytes: number;
  speechModelFile: string;
  speechArgs: string;
  speechIdleMs: number;
  speechRetries: number;
}

export function voiceSpeechConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): VoiceSpeechConfig {
  return {
    speechAuto: flag(env, 'ACC_VOICE_AUTO_SETUP', true),
    speechDir: env.ACC_VOICE_SPEECH_DIR ?? path.join(dataDir, 'speech'),
    speechBinUrl: env.ACC_VOICE_SPEECH_BIN_URL ?? 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip',
    speechBinSha256: (env.ACC_VOICE_SPEECH_BIN_SHA256 ?? '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb').toLowerCase(),
    speechBinBytes: int(env, 'ACC_VOICE_SPEECH_BIN_BYTES', 8_928_640),
    speechBinEntry: env.ACC_VOICE_SPEECH_BIN_ENTRY ?? 'Release/whisper-server.exe',
    speechModelUrl: env.ACC_VOICE_SPEECH_MODEL_URL ?? 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    speechModelSha256: (env.ACC_VOICE_SPEECH_MODEL_SHA256 ?? '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2').toLowerCase(),
    speechModelBytes: int(env, 'ACC_VOICE_SPEECH_MODEL_BYTES', 574_041_195),
    speechModelFile: env.ACC_VOICE_SPEECH_MODEL_FILE ?? 'ggml-large-v3-turbo-q5_0.bin',
    speechArgs: env.ACC_VOICE_SPEECH_ARGS ?? '-l auto',
    speechIdleMs: int(env, 'ACC_VOICE_SPEECH_IDLE_MS', 30_000),
    speechRetries: int(env, 'ACC_VOICE_SPEECH_RETRIES', 4),
  };
}

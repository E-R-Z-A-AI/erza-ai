import type { VoiceStatus } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { WHISPER_SERVICE } from '../../shared/config/whisper-model.ts';
import type { Transcriber } from '../models/index.ts';

export async function transcriptionState(config: Pick<Config, 'services' | 'voiceProbeMs'>, service: Transcriber | null, url: string | null): Promise<VoiceStatus['transcription']> {
  if (!service) return 'not-set-up';
  if (!url || !config.services.some((s) => s.name === WHISPER_SERVICE)) return 'ready';
  try {
    await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(config.voiceProbeMs) });
    return 'ready';
  } catch { return 'unreachable'; }
}

import type { VoiceStatus } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

export interface VoiceNotice { text: string; setup: boolean }

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

export function noticeFor({ transcription, speech }: VoiceStatus): VoiceNotice | null {
  if (!transcription || transcription === 'ready') return null;
  if (transcription === 'preparing') return { text: 'Speech-to-text is being set up.', setup: true };
  if (transcription === 'unreachable') return { text: 'Speech-to-text is starting or stopped; try again in a moment.', setup: false };
  if (speech?.phase === 'offer' || speech?.phase === 'failed') {
    return { text: `Speech-to-text is not set up yet. ERZA can set it up on this computer: a one-time download of about ${megabytes(speech.bytes)} MB, then it runs in the background.${speech.error ? ` Last try failed: ${speech.error}` : ''}`, setup: true };
  }
  return { text: 'Speech-to-text is not set up yet. Set it up in Models.', setup: false };
}

// Null when speech-to-text can be used, or when the bridge cannot say (then recording is tried and a failure is reported).
export async function transcriptionNotice(): Promise<VoiceNotice | null> {
  try { return noticeFor(await api<VoiceStatus>('/api/voice/status')); } catch { return null; }
}

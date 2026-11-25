import { CheckCircle2, CircleDashed, KeyRound, LockKeyhole, MinusCircle, XCircle } from 'lucide-react';
import type { ModelCategory, ModelHealthState, ProviderProtocol, ProviderView } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export const PROTOCOL_LABEL: Record<ProviderProtocol, string> = {
  'openai-compatible': 'OpenAI-compatible API', ollama: 'Ollama', 'whisper-cpp': 'whisper.cpp server', 'anthropic-compatible': 'Anthropic-compatible API', systemone: 'System One API (Jev, Laya)',
};

export function keyLook(p: ProviderView): StateLook {
  if (p.key.kind === 'env') return p.keyState === 'env-set'
    ? { label: `Key from ${p.key.name}`, tone: 'ok', icon: KeyRound }
    : { label: `${p.key.name} is not set`, tone: 'bad', icon: XCircle, hint: 'Set it in the environment ERZA starts with, then restart ERZA.' };
  if (p.key.kind === 'stored') return p.keyState === 'stored'
    ? { label: 'Key stored on this PC', tone: 'ok', icon: LockKeyhole }
    : { label: 'Stored key missing', tone: 'bad', icon: XCircle, hint: 'Store the key again.' };
  return { label: 'No key', tone: 'neutral', icon: MinusCircle };
}

export const HEALTH_LOOK: Record<ModelHealthState, StateLook> = {
  ok: { label: 'Answered', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  'not-tested': { label: 'Not tested', tone: 'neutral', icon: CircleDashed },
};

// The plain names the category cards lead with.
export const CATEGORY_NAME: Record<ModelCategory, string> = { embeddings: 'Search by meaning', transcription: 'Recordings to text', ocr: 'Text from scans', chat: 'Quick assistant', decisions: 'Typed decisions' };

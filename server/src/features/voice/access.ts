import type { AccessTable } from '../access/index.ts';

export const voiceAccess: AccessTable = {
  'GET /api/voice/config': { action: 'voice.read' },
  'POST /api/voice/speak': { action: 'voice.change' },
  'GET /api/voice/status': { action: 'voice.read' },
  'POST /api/voice/speech/setup': { action: 'voice.change' },
  'POST /api/voice/transcribe': { action: 'voice.change' },
};

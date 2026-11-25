import { describe, expect, it } from 'vitest';
import { transcriptionState } from '../../server/src/features/voice/availability.ts';
import type { Transcriber } from '../../server/src/features/models/index.ts';

const service = { id: 't', accepts: [], transcribe: async () => ({ text: '', segments: [] }) } as Transcriber;
const managed = { services: [{ name: 'whisper' }], voiceProbeMs: 300 } as never;

describe('transcriptionState', () => {
  it('is not set up without a service', async () => { expect(await transcriptionState(managed, null, 'http://127.0.0.1:1')).toBe('not-set-up'); });
  it('is ready for a service that is not managed here', async () => { expect(await transcriptionState({ services: [], voiceProbeMs: 300 } as never, service, 'http://127.0.0.1:1')).toBe('ready'); });
  it('is unreachable when the managed service does not answer', async () => { expect(await transcriptionState(managed, service, 'http://127.0.0.1:1')).toBe('unreachable'); });
});

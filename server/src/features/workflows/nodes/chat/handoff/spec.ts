import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';

export const HANDOFF_PORTS = ['back', 'timeout', 'unavailable'] as const;

export const spec = defineSpec({
  type: 'chat.handoff', category: 'human',
  config: z.strictObject({ history: stateKey, timeout: z.strictObject({ amount: z.int().min(1), unit: z.enum(['minutes', 'hours']) }).optional() }),
  ports: () => ({ in: ['in'], out: [...HANDOFF_PORTS] }), writes: () => [],
  help: { summary: 'Hands the conversation to a person of the client\'s staff, who answer from their paired Telegram group. The bot stays silent until they end it (back), nobody takes it in time (timeout), or nobody can be asked at all (unavailable). Lead every path from back to a model step through a guard.', example: 'When the visitor sends /human, ask a person to take over, and carry on with the bot after.' },
});

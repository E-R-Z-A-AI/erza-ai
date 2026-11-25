import type { AccessTable } from '../access/index.ts';

export const assistantAccess: AccessTable = {
  'POST /api/assistant/proposals/:id/confirm': { action: 'assistant.change' },
  'POST /api/assistant/proposals/:id/reject': { action: 'assistant.change' },
  'POST /api/assistant/route': { action: 'assistant.change' },
};

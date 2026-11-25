import type { AccessTable } from '../access/index.ts';

export const executorAccess: AccessTable = {
  'POST /api/executor/:sessionId/edit': { action: 'executor.call' },
  'POST /api/executor/:sessionId/run': { action: 'executor.call' },
  'POST /api/executor/:sessionId/write': { action: 'executor.call' },
  'POST /api/executor/mcp-check': { action: 'executor.call' },
};

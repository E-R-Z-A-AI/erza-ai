import type { AccessTable } from '../access/index.ts';

export const sandboxAccess: AccessTable = {
  'GET /api/sandbox': { action: 'sandbox.read' },
  'POST /api/sandbox/hooks/convert': { action: 'sandbox.change' },
};

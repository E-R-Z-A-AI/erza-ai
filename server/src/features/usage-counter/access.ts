import type { AccessTable } from '../access/index.ts';

export const usageCounterAccess: AccessTable = {
  'GET /api/usage/unused': { action: 'usage-counter.read' },
  'POST /api/usage/view': { action: 'usage-counter.change' },
};

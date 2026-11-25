import type { AccessTable } from '../access/index.ts';

export const userHarnessAccess: AccessTable = {
  'GET /api/user-harness': { action: 'user-harness.read' },
  'POST /api/user-harness/disable': { action: 'user-harness.change' },
  'POST /api/user-harness/enable': { action: 'user-harness.change' },
  'POST /api/user-harness/per-project': { action: 'user-harness.change' },
  'POST /api/user-tools/:tool': { action: 'user-harness.change' },
};

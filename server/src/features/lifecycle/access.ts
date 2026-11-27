import type { AccessTable } from '../access/index.ts';

export const lifecycleAccess: AccessTable = {
  'GET /api/lifecycle/checks': { action: 'lifecycle.read' },
  'POST /api/lifecycle/restart': { action: 'lifecycle.change' },
  'POST /api/lifecycle/stop': { action: 'lifecycle.change' },
  'GET /api/lifecycle/update': { action: 'lifecycle.read' },
  'POST /api/lifecycle/update': { action: 'lifecycle.change' },
  'GET /api/lifecycle/version': { action: 'lifecycle.read' },
  'POST /api/lifecycle/structured-dump': { action: 'lifecycle.change' },
};

import type { AccessTable } from '../access/index.ts';

export const setupAccess: AccessTable = {
  'GET /api/setup': { action: 'setup.read' },
  'PUT /api/setup': { action: 'setup.change' },
  'POST /api/setup/install/': { action: 'setup.install' },
  'POST /api/setup/install/:id': { action: 'setup.install' },
  'POST /api/setup/sign-in/:runtime': { action: 'setup.install' },
  'POST /api/setup/download/:runtime': { action: 'setup.install' },
  'POST /api/setup/reset': { action: 'setup.change' },
};

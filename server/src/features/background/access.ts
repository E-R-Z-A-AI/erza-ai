import type { AccessTable } from '../access/index.ts';

export const backgroundAccess: AccessTable = {
  'GET /api/background': { action: 'background.read' },
  'GET /api/background/spend': { action: 'background.read' },
  'PUT /api/background/setting': { action: 'background.change' },
  'POST /api/background/consent/:projectId': { action: 'background.change' },
};

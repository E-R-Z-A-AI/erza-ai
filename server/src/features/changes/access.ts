import type { AccessTable } from '../access/index.ts';

export const changesAccess: AccessTable = {
  'GET /api/projects/:id/changes': { action: 'artifacts.read' },
  'GET /api/projects/:id/changes/pull': { action: 'artifacts.read' },
};
